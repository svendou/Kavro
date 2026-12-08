use russh::{
    client,
    keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate},
    ChannelMsg,
};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::OnceCell;

use crate::{credentials, Reply};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    #[serde(default)]
    settings: ConnectSettings,
    id: String,
    hostname: String,
    port: u16,
    username: String,
    fingerprint: Option<String>,
    previous_fingerprint: Option<String>,
    key_file: Option<String>,
    #[serde(default)]
    agent: bool,
    secret: Option<String>,
    #[serde(default)]
    remember: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectSettings {
    timeout: Option<u64>,
    keepalive: Option<u64>,
    keepalive_failures: Option<usize>,
}

#[derive(Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum OpenResult {
    Connected { credential_warning: Option<String> },
    Credential { reason: Option<String> },
    Unverified { fingerprint: String, changed: bool },
}

pub struct CheckKey {
    expected: Option<String>,
    received: Arc<Mutex<Option<String>>>,
}

impl client::Handler for CheckKey {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
        let accepted = self.expected.as_ref() == Some(&fingerprint);
        *self.received.lock().unwrap() = Some(fingerprint);
        Ok(accepted)
    }
}

pub struct Remote {
    pub hostname: String,
    pub handle: client::Handle<CheckKey>,
    sftp: OnceCell<SftpSession>,
    directory_sftp: Mutex<Option<SftpSession>>,
    bash: OnceCell<bool>,
    linux: OnceCell<bool>,
    last_sample: Mutex<Option<Sample>>,
}

async fn authenticate_agent(
    handle: &mut client::Handle<CheckKey>,
    username: &str,
    key_file: Option<&str>,
) -> Reply<()> {
    use russh::keys::agent::{client::AgentClient, AgentIdentity};

    let preferred = key_file
        .map(|path| {
            russh::keys::load_public_key(crate::files::local_path(path))
                .map_err(|error| format!("无法读取 Agent 公钥 · {error}"))
        })
        .transpose()?;
    let hash = handle
        .best_supported_rsa_hash()
        .await
        .map_err(|error| error.to_string())?
        .flatten();

    #[cfg(unix)]
    let mut agent = AgentClient::connect_env().await
        .map_err(|error| format!("无法连接本机 SSH Agent · {error}"))?;
    #[cfg(unix)]
    let identities = agent.request_identities().await.map_err(|error| error.to_string())?;

    #[cfg(windows)]
    let (mut agent, identities) = {
        let configured = std::env::var("SSH_AUTH_SOCK").ok().filter(|path| !path.is_empty());
        let pipe = configured.as_deref()
            .filter(|path| path.to_ascii_lowercase().starts_with(r"\\.\pipe\"))
            .unwrap_or(r"\\.\pipe\openssh-ssh-agent");
        let primary = tokio::time::timeout(Duration::from_secs(2), async {
            let mut agent = AgentClient::connect_named_pipe(pipe).await?.dynamic();
            let identities = agent.request_identities().await?;
            Ok::<_, russh::keys::Error>((agent, identities))
        }).await;
        let matched = |identities: &[AgentIdentity]| identities.iter().any(|identity| {
            preferred.as_ref().is_none_or(|key| key.key_data() == identity.public_key().key_data())
        });
        match primary {
            Ok(Ok((agent, identities))) if matched(&identities) => (agent, identities),
            _ => {
                let mut agent = AgentClient::connect_pageant().await
                    .map_err(|error| format!("无法使用本机 SSH Agent，请检查 OpenSSH、兼容命名管道或 Pageant · {error}"))?
                    .dynamic();
                let identities = agent.request_identities().await.map_err(|error| error.to_string())?;
                (agent, identities)
            }
        }
    };
    let matching = identities.into_iter().filter(|identity| {
        preferred
            .as_ref()
            .is_none_or(|key| key.key_data() == identity.public_key().key_data())
    });
    for identity in matching.take(3) {
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                handle
                    .authenticate_publickey_with(username, key, hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                handle
                    .authenticate_certificate_with(username, certificate, hash, &mut agent)
                    .await
            }
        };
        if result.is_ok_and(|auth| auth.success()) {
            return Ok(());
        }
    }
    Err("SSH Agent 中的密钥未能通过认证".into())
}

impl Remote {
    pub async fn connect(host: Connection) -> Reply<Result<(Self, Option<String>), OpenResult>> {
        let hostname = host.hostname.trim();
        let username = host.username.trim();
        if hostname.is_empty() || username.is_empty() || host.port == 0 {
            return Err("请输入有效的主机、端口和用户名".into());
        }
        let received = Arc::new(Mutex::new(None));
        let verifier = CheckKey {
            expected: host.fingerprint.clone(),
            received: received.clone(),
        };
        let keepalive = host.settings.keepalive.unwrap_or(20).min(300);
        let timeout = Duration::from_secs(host.settings.timeout.unwrap_or(15).clamp(5, 120));
        let config = Arc::new(client::Config {
            nodelay: true,
            keepalive_interval: (keepalive != 0).then(|| Duration::from_secs(keepalive)),
            keepalive_max: host.settings.keepalive_failures.unwrap_or(3).clamp(1, 20),
            ..Default::default()
        });
        let connection = tokio::time::timeout(
            timeout,
            client::connect(config, (hostname, host.port), verifier),
        )
        .await
        .map_err(|_| "SSH 握手超时".to_owned())?;
        let mut handle = match connection {
            Ok(handle) => handle,
            Err(error) => {
                if let Some(actual) = received.lock().unwrap().clone() {
                    if host.fingerprint.as_ref() != Some(&actual) {
                        return Ok(Err(OpenResult::Unverified {
                            fingerprint: actual,
                            changed: host.fingerprint.is_some(),
                        }));
                    }
                }
                return Err(format!("SSH 握手失败 · {error}"));
            }
        };
        let identity = credentials::Identity {
            hostname: hostname.to_owned(),
            port: host.port,
            username: username.to_owned(),
            fingerprint: Some(host.fingerprint.ok_or("缺少经过验证的主机指纹")?),
            key_file: host.key_file.filter(|path| !path.trim().is_empty()),
        };
        let supplied = host.secret.is_some();
        if host.agent {
            tokio::time::timeout(
                timeout,
                authenticate_agent(&mut handle, username, identity.key_file.as_deref()),
            )
            .await
            .map_err(|_| "SSH Agent 认证超时".to_owned())??;
            return Ok(Ok((
                Self {
                    hostname: hostname.to_owned(),
                    handle,
                    sftp: OnceCell::new(),
                    directory_sftp: Mutex::new(None),
                    bash: OnceCell::new(),
                    linux: OnceCell::new(),
                    last_sample: Mutex::new(None),
                },
                None,
            )));
        }
        let mut read_error = None;
        let mut migrate_credential = false;
        let secret = match host.secret {
            Some(secret) => Some(secret),
            None => {
                let current = credentials::read(host.id.clone(), identity.clone()).await;
                let result = match (current, host.previous_fingerprint) {
                    (Ok(None), Some(previous))
                        if identity.fingerprint.as_ref() != Some(&previous) =>
                    {
                        let mut prior_identity = identity.clone();
                        prior_identity.fingerprint = Some(previous);
                        let prior = credentials::read(host.id.clone(), prior_identity).await;
                        migrate_credential = matches!(&prior, Ok(Some(_)));
                        prior
                    }
                    (result, _) => result,
                };
                match result {
                    Ok(secret) => secret,
                    Err(error) => {
                        read_error = Some(error);
                        None
                    }
                }
            }
        };
        if identity.key_file.is_none() && secret.is_none() {
            return Ok(Err(OpenResult::Credential { reason: read_error }));
        }
        let auth = async {
            if let Some(path) = &identity.key_file {
                let password = secret.as_deref().filter(|value| !value.is_empty());
                let key = match load_secret_key(crate::files::local_path(path), password) {
                    Ok(key) => key,
                    Err(error) if !supplied => return Ok(Err(error.to_string())),
                    Err(error) => return Err(error.to_string()),
                };
                let hash = handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|error| error.to_string())?
                    .flatten();
                handle
                    .authenticate_publickey(
                        username,
                        PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                    )
                    .await
            } else {
                handle
                    .authenticate_password(username, secret.as_deref().unwrap_or_default())
                    .await
            }
            .map(Ok)
            .map_err(|error| error.to_string())
        };
        let auth = tokio::time::timeout(timeout, auth)
            .await
            .map_err(|_| "SSH 认证超时".to_owned())??;
        let failure = match auth {
            Ok(result) if result.success() => None,
            Ok(_) => Some("SSH 认证失败，请检查用户名、密码或私钥".to_owned()),
            Err(error) => Some(error),
        };
        if let Some(reason) = failure {
            return Ok(Err(OpenResult::Credential {
                reason: Some(reason),
            }));
        }
        let warning = if (host.remember && supplied) || migrate_credential {
            credentials::remember(host.id, identity, secret.unwrap_or_default())
                .await
                .err()
        } else {
            None
        };
        Ok(Ok((
            Self {
                hostname: hostname.to_owned(),
                handle,
                sftp: OnceCell::new(),
                    directory_sftp: Mutex::new(None),
                bash: OnceCell::new(),
                linux: OnceCell::new(),
                last_sample: Mutex::new(None),
            },
            warning,
        )))
    }

    pub async fn uses_bash(&self) -> bool {
        *self
            .bash
            .get_or_init(|| async {
                tokio::time::timeout(Duration::from_secs(2), self.exec("echo \"$SHELL\""))
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .is_some_and(|shell| {
                        shell
                            .lines()
                            .last()
                            .is_some_and(|line| line.ends_with("/bash"))
                    })
            })
            .await
    }

    async fn open_sftp(&self) -> Reply<SftpSession> {
        let open = async {
            let channel = self.handle.channel_open_session().await.map_err(|error| error.to_string())?;
            channel.request_subsystem(true, "sftp").await.map_err(|error| error.to_string())?;
            SftpSession::new(channel.into_stream()).await.map_err(|error| error.to_string())
        };
        tokio::time::timeout(Duration::from_secs(15), open)
            .await
            .map_err(|_| "SFTP 子系统启动超时".to_owned())?
    }

    pub async fn sftp(&self) -> Reply<&SftpSession> {
        self.sftp.get_or_try_init(|| self.open_sftp()).await
    }

    pub async fn list_directory(&self, path: &str) -> Reply<crate::files::Directory> {
        // A cancelled read drops this channel and releases its directory handles.
        let cached = self.directory_sftp.lock().unwrap().take();
        let session = match cached {
            Some(session) => session,
            None => self.open_sftp().await?,
        };
        let result = crate::files::list_remote(&session, path).await;
        if result.is_ok() {
            *self.directory_sftp.lock().unwrap() = Some(session);
        }
        result
    }

    pub async fn exec(&self, command: &str) -> Reply<String> {
        let run = async {
            let mut channel = self
                .handle
                .channel_open_session()
                .await
                .map_err(|error| error.to_string())?;
            channel
                .exec(true, command)
                .await
                .map_err(|error| error.to_string())?;
            let mut out = Vec::new();
            let mut err = Vec::new();
            let mut status = None;
            while let Some(event) = channel.wait().await {
                match event {
                    ChannelMsg::Data { data } => out.extend_from_slice(&data),
                    ChannelMsg::ExtendedData { data, .. } => err.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
                if out.len() + err.len() > 4 * 1024 * 1024 {
                    let _ = channel.close().await;
                    return Err("远端输出超过 4 MiB".into());
                }
            }
            if status == Some(0) {
                return Ok(String::from_utf8_lossy(&out).into_owned());
            }
            let error = String::from_utf8_lossy(&err);
            if !error.trim().is_empty() {
                return Err(error.trim().into());
            }
            Err(format!("远端命令执行失败 ({status:?})"))
        };
        tokio::time::timeout(Duration::from_secs(30), run)
            .await
            .map_err(|_| "远端命令超时".to_owned())?
    }

    pub async fn docker_list(&self, images: bool) -> Reply<Vec<serde_json::Value>> {
        let command = if images {
            "docker image ls -a --no-trunc --format '{{json .}}'"
        } else {
            "docker container ls -a --no-trunc --format '{{json .}}'"
        };
        self.exec(command)
            .await?
            .lines()
            .map(|line| serde_json::from_str(line).map_err(|error| error.to_string()))
            .collect()
    }

    pub async fn docker_image_users(&self, image: &str) -> Reply<Vec<String>> {
        let image = docker_id(image)?;
        let command =
            format!("docker container ls -a --filter ancestor={image} --format '{{{{.Names}}}}'");
        Ok(self
            .exec(&command)
            .await?
            .lines()
            .map(str::to_owned)
            .collect())
    }

    pub async fn docker_action(
        &self,
        action: &str,
        object: &str,
        force: bool,
        volumes: bool,
    ) -> Reply<String> {
        let force_arg = if force { " --force" } else { "" };
        let volumes_arg = if volumes { " --volumes" } else { "" };
        let command = match action {
            "start" => format!("docker start {id}", id = docker_id(object)?),
            "stop" => format!("docker stop {id}", id = docker_id(object)?),
            "restart" => format!("docker restart {id}", id = docker_id(object)?),
            "remove" => format!(
                "docker container rm{force_arg}{volumes_arg} {id}",
                id = docker_id(object)?
            ),
            "inspect" => format!("docker inspect {id}", id = docker_id(object)?),
            "image-remove" => {
                if !force && !self.docker_image_users(object).await?.is_empty() {
                    return Err("该镜像已有容器引用，请重新查看引用关系。".into());
                }
                format!("docker image rm{force_arg} {id}", id = docker_id(object)?)
            }
            "image-inspect" => format!("docker image inspect {id}", id = docker_id(object)?),
            "image-history" => format!("docker image history {id}", id = docker_id(object)?),
            "prune" => "docker image prune --force --filter dangling=true".into(),
            _ => return Err("未知的 Docker 操作".into()),
        };
        self.exec(&command).await
    }

    pub async fn metrics(&self) -> Reply<Option<Metrics>> {
        let linux = self
            .linux
            .get_or_init(|| async {
                self.exec("uname -s")
                    .await
                    .is_ok_and(|name| name.trim() == "Linux")
            })
            .await;
        if !linux {
            return Ok(None);
        }
        let command = concat!(
            "awk '/^cpu / {t=0;for(i=2;i<=9&&i<=NF;i++)t+=$i;print t,$5+$6} /^cpu[0-9]+ / {n++} END {print n+0}' /proc/stat && ",
            "awk '/^MemTotal:/ {t=$2} /^MemAvailable:/ {a=$2} END {print t,a}' /proc/meminfo && ",
            "awk 'NR>2 && $1!=\"lo:\" {rx+=$2;tx+=$10} END {printf \"%.0f %.0f\\n\",rx,tx}' /proc/net/dev && ",
            "LC_ALL=C df -Pk / | awk 'END {print $2,$3}'"
        );
        let timestamp = Instant::now();
        let output = self.exec(command).await?;
        let values: Vec<u64> = output
            .split_whitespace()
            .filter_map(|value| value.parse().ok())
            .collect();
        let [cpu_total, cpu_idle, cpu_cores, ram_total, ram_available, rx, tx, disk_total, disk_used] =
            values.as_slice()
        else {
            return Ok(None);
        };
        let sample = Sample {
            timestamp,
            total: *cpu_total,
            idle: *cpu_idle,
            rx: *rx,
            tx: *tx,
        };
        let previous = self.last_sample.lock().unwrap().replace(sample);
        let (cpu, rx_rate, tx_rate) =
            previous
                .filter(|old| old.timestamp < timestamp)
                .map_or((None, None, None), |old| {
                    let elapsed = (timestamp - old.timestamp).as_secs_f64();
                    let delta = sample.total.saturating_sub(old.total);
                    let active = delta.saturating_sub(sample.idle.saturating_sub(old.idle));
                    (
                        (delta > 0).then(|| active as f64 / delta as f64 * 100.0),
                        Some(sample.rx.saturating_sub(old.rx) as f64 / elapsed),
                        Some(sample.tx.saturating_sub(old.tx) as f64 / elapsed),
                    )
                });
        Ok(Some(Metrics {
            cpu,
            cpu_cores: *cpu_cores,
            rx_rate,
            tx_rate,
            memory_used: ram_total.saturating_sub(*ram_available) * 1024,
            memory_total: ram_total * 1024,
            disk_used: disk_used * 1024,
            disk_total: disk_total * 1024,
        }))
    }
}

pub fn docker_id(value: &str) -> Reply<&str> {
    let id = value.strip_prefix("sha256:").unwrap_or(value);
    if !(12..=64).contains(&id.len()) || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("无效的容器或镜像 ID".into());
    }
    Ok(value)
}

#[derive(Clone, Copy)]
struct Sample {
    timestamp: Instant,
    total: u64,
    idle: u64,
    rx: u64,
    tx: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    cpu: Option<f64>,
    cpu_cores: u64,
    rx_rate: Option<f64>,
    tx_rate: Option<f64>,
    memory_used: u64,
    memory_total: u64,
    disk_used: u64,
    disk_total: u64,
}

#[cfg(test)]
mod tests {
    #[test]
    fn docker_ids_cannot_supply_shell_arguments() {
        use super::docker_id;
        assert!(docker_id("sha256:ab1234567890").is_ok());
        for value in ["$(id)", "ab1234567890; id", "-12345678901", "abc"] {
            assert!(docker_id(value).is_err());
        }
    }
}
