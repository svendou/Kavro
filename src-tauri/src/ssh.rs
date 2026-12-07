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

use crate::Reply;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    hostname: String,
    port: u16,
    username: String,
    fingerprint: Option<String>,
    key_file: Option<String>,
    secret: String,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum OpenResult {
    Connected,
    Unverified { fingerprint: String },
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
    pub handle: client::Handle<CheckKey>,
    sftp: OnceCell<SftpSession>,
    last_sample: Mutex<Option<Sample>>,
}

impl Remote {
    pub async fn connect(host: Connection) -> Reply<Result<Self, String>> {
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
        let config = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(20)),
            keepalive_max: 3,
            ..Default::default()
        });
        let connection = tokio::time::timeout(
            Duration::from_secs(15),
            client::connect(config, (hostname, host.port), verifier),
        )
        .await
        .map_err(|_| "SSH 握手超时".to_owned())?;
        let mut handle = match connection {
            Ok(handle) => handle,
            Err(error) => {
                if let Some(actual) = received.lock().unwrap().clone() {
                    if host.fingerprint.is_none() {
                        return Ok(Err(actual));
                    }
                    if host.fingerprint != Some(actual.clone()) {
                        return Err(format!(
                            "服务器主机密钥发生变化，已停止连接。当前指纹 {actual}"
                        ));
                    }
                }
                return Err(format!("SSH 握手失败 · {error}"));
            }
        };
        let auth = async {
            if let Some(path) = host.key_file.filter(|path| !path.trim().is_empty()) {
                let password = (!host.secret.is_empty()).then_some(host.secret.as_str());
                let key =
                    load_secret_key(path.trim(), password).map_err(|error| error.to_string())?;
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
                handle.authenticate_password(username, host.secret).await
            }
            .map_err(|error| error.to_string())
        };
        let auth = tokio::time::timeout(Duration::from_secs(15), auth)
            .await
            .map_err(|_| "SSH 认证超时".to_owned())??;
        if !auth.success() {
            return Err("SSH 认证失败，请检查用户名、密码或私钥".into());
        }
        Ok(Ok(Self {
            handle,
            sftp: OnceCell::new(),
            last_sample: Mutex::new(None),
        }))
    }

    pub async fn sftp(&self) -> Reply<&SftpSession> {
        self.sftp
            .get_or_try_init(|| async {
                let open = async {
                    let channel = self
                        .handle
                        .channel_open_session()
                        .await
                        .map_err(|error| error.to_string())?;
                    channel
                        .request_subsystem(true, "sftp")
                        .await
                        .map_err(|error| error.to_string())?;
                    SftpSession::new(channel.into_stream())
                        .await
                        .map_err(|error| error.to_string())
                };
                tokio::time::timeout(Duration::from_secs(15), open)
                    .await
                    .map_err(|_| "SFTP 子系统启动超时".to_owned())?
            })
            .await
    }

    async fn exec(&self, command: &str) -> Reply<String> {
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

    pub async fn docker_action(&self, action: &str, object: &str) -> Reply<String> {
        let command = match action {
            "start" => format!("docker start {id}", id = docker_id(object)?),
            "stop" => format!("docker stop {id}", id = docker_id(object)?),
            "restart" => format!("docker restart {id}", id = docker_id(object)?),
            "remove" => format!("docker container rm {id}", id = docker_id(object)?),
            "logs" => format!("docker logs --tail 150 {id} 2>&1", id = docker_id(object)?),
            "inspect" => format!("docker inspect {id}", id = docker_id(object)?),
            "image-remove" => format!("docker image rm {id}", id = docker_id(object)?),
            "image-inspect" => format!("docker image inspect {id}", id = docker_id(object)?),
            "image-history" => format!("docker image history {id}", id = docker_id(object)?),
            "prune" => "docker image prune --force --filter dangling=true".into(),
            _ => return Err("未知的 Docker 操作".into()),
        };
        self.exec(&command).await
    }

    pub async fn metrics(&self) -> Reply<Metrics> {
        let command = concat!(
            "awk '/^cpu / {t=0;for(i=2;i<=9&&i<=NF;i++)t+=$i;print t,$5+$6}' /proc/stat && ",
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
        let [cpu_total, cpu_idle, ram_total, ram_available, rx, tx, disk_total, disk_used] =
            values.as_slice()
        else {
            return Err("当前主机未提供 Linux 遥测数据".into());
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
        Ok(Metrics {
            cpu,
            rx_rate,
            tx_rate,
            memory_used: ram_total.saturating_sub(*ram_available) * 1024,
            memory_total: ram_total * 1024,
            disk_used: disk_used * 1024,
            disk_total: disk_total * 1024,
        })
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
