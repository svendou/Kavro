use crate::lock::MutexExt;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::Reply;

const API: &str = "https://api.github.com";
const OAUTH_CLIENT_ID: &str = "Ov23liRWroZEIZjcpXDB";
const SYNC_REPO: &str = "kavro-sync";
const MAX_FILE: usize = 8 * 1024 * 1024;
const MAX_ENCODED_FILE: usize = MAX_FILE.div_ceil(3) * 4;
static ACCOUNT_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn client(proxy: Option<&str>) -> Reply<Client> {
    // Keep ring aligned with sqlx (tls-rustls-ring-webpki) for zero-CMake cross-platform builds.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = Client::builder()
        .user_agent("Kavro")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(20));
    if let Some(proxy) = proxy.map(str::trim).filter(|address| !address.is_empty()) {
        let invalid = "网络代理地址无效";
        let url = reqwest::Url::parse(proxy).map_err(|_| invalid)?;
        if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || !matches!(url.path(), "" | "/")
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(invalid.into());
        }
        builder = builder.proxy(reqwest::Proxy::all(url).map_err(|_| invalid)?);
    }
    builder.build().map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn test_network_proxy(proxy: Option<String>) -> Reply<()> {
    let response = client(proxy.as_deref())?
        .get(format!("{API}/rate_limit"))
        .timeout(std::time::Duration::from_secs(12))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(format!("GitHub 返回 HTTP {}", response.status()))
    }
}

fn repo_url(repository: &str) -> Reply<String> {
    let (owner, name) = repository
        .split_once('/')
        .ok_or("请输入 owner/repository")?;
    let valid = |value: &str| {
        !value.is_empty()
            && value.len() <= 100
            && value != "."
            && value != ".."
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    };
    if !valid(owner) || !valid(name) {
        return Err("仓库名称无效".into());
    }
    Ok(format!("{API}/repos/{owner}/{name}"))
}

async fn json_response(response: reqwest::Response) -> Reply<Value> {
    let status = response.status();
    if !status.is_success() {
        return Err(format!("GitHub 请求失败 · HTTP {status}"));
    }
    response.json().await.map_err(|error| error.to_string())
}

struct BackupFile {
    repository_url: String,
    url: String,
    branch: String,
}

async fn private_repository(client: &Client, repository: &str, token: &str) -> Reply<BackupFile> {
    let url = repo_url(repository)?;
    let repo = json_response(
        client
            .get(&url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|error| error.to_string())?,
    )
    .await?;
    if repo["private"] != true || repo["visibility"] == "internal" {
        return Err("请选择私有 GitHub 仓库".into());
    }
    let branch = repo["default_branch"]
        .as_str()
        .filter(|branch| !branch.is_empty())
        .ok_or("无法识别同步仓库的默认分支")?;
    Ok(BackupFile {
        url: format!("{url}/contents/kavro-sync-v1.json"),
        repository_url: url,
        branch: branch.to_owned(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRepository {
    login: String,
    repository: String,
}

#[tauri::command]
pub async fn github_sync_repository(
    token: String,
    existing: Option<String>,
    proxy: Option<String>,
) -> Reply<SyncRepository> {
    let client = client(proxy.as_deref())?;
    let user = json_response(
        client
            .get(format!("{API}/user"))
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|error| error.to_string())?,
    )
    .await?;
    let login = user["login"].as_str().ok_or("无法识别 GitHub 账号")?;
    if let Some(repository) = existing {
        private_repository(&client, &repository, &token)
            .await
            .map_err(|error| format!("无法访问原同步仓库 {repository} · {error}"))?;
        return Ok(SyncRepository {
            login: login.to_owned(),
            repository,
        });
    }
    let repository = format!("{login}/{SYNC_REPO}");
    let url = repo_url(&repository)?;
    let current = client
        .get(url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let repo = if current.status() == StatusCode::NOT_FOUND {
        let created = client
            .post(format!("{API}/user/repos"))
            .bearer_auth(&token)
            .json(&json!({
                "name": SYNC_REPO,
                "description": "Encrypted Kavro configuration",
                "private": true,
                "auto_init": true
            }))
            .send()
            .await
            .map_err(|error| error.to_string())?;
        if created.status() == StatusCode::UNPROCESSABLE_ENTITY {
            // Another signed-in Kavro instance may have just created the repository.
            let existing = client
                .get(repo_url(&repository)?)
                .bearer_auth(&token)
                .send()
                .await
                .map_err(|error| error.to_string())?;
            if existing.status() == StatusCode::NOT_FOUND {
                return Err("无法创建 kavro-sync，请确认账号允许创建私有仓库".into());
            }
            json_response(existing).await?
        } else {
            json_response(created).await?
        }
    } else {
        json_response(current).await?
    };
    if repo["private"] != true
        || repo["visibility"] == "internal"
        || !repo["full_name"]
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(&repository))
    {
        return Err("现有 kavro-sync 仓库必须属于当前账号且设为私有".into());
    }
    if repo["permissions"]["push"] == false {
        return Err("当前账号没有写入 kavro-sync 的权限".into());
    }
    Ok(SyncRepository {
        login: login.to_owned(),
        repository,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    sha: String,
    content: String,
}

#[derive(Serialize)]
pub struct RemoteBackup {
    branch: String,
    snapshot: Option<Snapshot>,
}

#[tauri::command]
pub async fn github_read(
    repository: String,
    token: String,
    proxy: Option<String>,
) -> Reply<RemoteBackup> {
    let client = client(proxy.as_deref())?;
    let backup = private_repository(&client, &repository, &token).await?;
    let snapshot = read_backup(&client, &backup, &token).await?;
    Ok(RemoteBackup {
        branch: backup.branch,
        snapshot,
    })
}

async fn read_backup(client: &Client, backup: &BackupFile, token: &str) -> Reply<Option<Snapshot>> {
    let mut url = reqwest::Url::parse(&backup.url).map_err(|error| error.to_string())?;
    url.query_pairs_mut().append_pair("ref", &backup.branch);
    let response = client
        .get(url)
        .header(
            reqwest::header::ACCEPT,
            "application/vnd.github.object+json",
        )
        .header(reqwest::header::CACHE_CONTROL, "no-cache")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let data = json_response(response).await?;
    let sha = data["sha"]
        .as_str()
        .filter(|sha| sha.len() == 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("缺少有效的文件版本")?;
    validate_backup_size(&data)?;
    let content = if data["encoding"] == "base64" {
        backup_content(&data)?
    } else if data["encoding"] == "none" {
        // The Contents API omits the body for files over 1 MiB. Pin the
        // follow-up to the exact blob so a concurrent upload cannot mix revisions.
        let blob = json_response(
            client
                .get(format!("{}/git/blobs/{sha}", backup.repository_url))
                .bearer_auth(token)
                .send()
                .await
                .map_err(|error| error.to_string())?,
        )
        .await?;
        if blob["sha"] != sha || blob["encoding"] != "base64" {
            return Err("同步文件版本或格式无效".into());
        }
        validate_backup_size(&blob)?;
        backup_content(&blob)?
    } else {
        return Err("同步文件格式无效".into());
    };
    Ok(Some(Snapshot {
        sha: sha.to_owned(),
        content,
    }))
}

fn validate_backup_size(data: &Value) -> Reply<()> {
    let size = data["size"].as_u64().ok_or("缺少同步文件大小")?;
    if size > MAX_FILE as u64 {
        return Err("加密后的同步文件超过 8 MiB".into());
    }
    Ok(())
}

fn backup_content(data: &Value) -> Reply<String> {
    let encoded = data["content"].as_str().ok_or("同步文件格式无效")?;
    let content: String = encoded
        .chars()
        .filter(|character| !character.is_ascii_whitespace())
        .collect();
    if content.is_empty() || content.len() > MAX_ENCODED_FILE {
        return Err("同步文件为空或超过 8 MiB".into());
    }
    Ok(content)
}

#[tauri::command]
pub async fn github_write(
    repository: String,
    content: String,
    sha: Option<String>,
    branch: String,
    proxy: Option<String>,
    account: SavedGitHub,
) -> Reply<()> {
    let unpadded = content.trim_end_matches('=');
    let padding = content.len() - unpadded.len();
    if content.is_empty()
        || content.len() % 4 != 0
        || padding > 2
        || !unpadded
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
    {
        return Err("同步文件编码无效".into());
    }
    if content.len() / 4 * 3 - padding > MAX_FILE {
        return Err("加密后的同步文件超过 8 MiB".into());
    }
    let client = client(proxy.as_deref())?;
    let token = &account.token;
    let backup = private_repository(&client, &repository, token).await?;
    if backup.branch != branch {
        return Err("同步仓库的默认分支已变化，请重新预览后上传".into());
    }
    let mut data = json!({
        "message": "Sync encrypted Kavro settings",
        "content": content,
        "branch": backup.branch,
    });
    if let Some(sha) = sha {
        data["sha"] = Value::String(sha);
    }
    let response = {
        let _account = lock_saved_account(&account).await?;
        client
            .put(&backup.url)
            .bearer_auth(token)
            .json(&data)
            .send()
            .await
            .map_err(|error| error.to_string())?
    };
    if response.status() == StatusCode::CONFLICT
        || response.status() == StatusCode::UNPROCESSABLE_ENTITY
    {
        return Err("远端文件已变化，请重新读取再同步".into());
    }
    let written = json_response(response).await?;
    let sha = written["content"]["sha"]
        .as_str()
        .ok_or("GitHub 未返回已写入文件的版本")?;
    for attempt in 0..3 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(350 * attempt)).await;
        }
        match read_backup(&client, &backup, token).await {
            Ok(Some(snapshot)) if snapshot.sha == sha && snapshot.content == content => {
                return Ok(())
            }
            Ok(_) => continue,
            Err(error) => return Err(format!("备份已提交，但 GitHub 读回校验失败 · {error}")),
        }
    }
    Err("备份已提交，但尚未从仓库默认分支读回相同版本。请刷新仓库后再试。".into())
}

#[derive(Deserialize, Serialize)]
pub struct DeviceCode {
    device_code: String,
    user_code: String,
    interval: u64,
    expires_in: u64,
}

#[tauri::command]
pub async fn github_device_start(proxy: Option<String>) -> Reply<DeviceCode> {
    let response = client(proxy.as_deref())?
        .post("https://github.com/login/device/code")
        .header("Accept", "application/json")
        .form(&[("client_id", OAUTH_CLIENT_ID), ("scope", "repo")])
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let code: DeviceCode = serde_json::from_value(json_response(response).await?)
        .map_err(|_| "无法启动 GitHub 设备授权。请稍后重试")?;
    if code.user_code.trim().is_empty() || code.device_code.is_empty() || code.expires_in == 0 {
        return Err("GitHub 未返回可用的设备码，请重新连接".into());
    }
    Ok(code)
}

#[tauri::command]
pub async fn github_device_poll(device_code: String, proxy: Option<String>) -> Reply<Value> {
    let response = client(proxy.as_deref())?
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", OAUTH_CLIENT_ID),
            ("device_code", device_code.as_str()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?;
    json_response(response).await
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedGitHub {
    token: String,
    repository: Option<String>,
}

pub async fn lock_saved_account(
    expected: &SavedGitHub,
) -> Reply<tokio::sync::MutexGuard<'static, ()>> {
    let guard = ACCOUNT_LOCK.lock().await;
    if saved_account(None, None, true).await?.as_ref() != Some(expected) {
        return Err("GitHub 连接已变化，请重新打开同步设置。".into());
    }
    Ok(guard)
}

#[tauri::command]
pub async fn github_saved_token(
    app: AppHandle,
    save: Option<String>,
    repository: Option<String>,
    expected: Option<SavedGitHub>,
    background: Option<bool>,
) -> Reply<Option<SavedGitHub>> {
    let _guard = match expected.as_ref() {
        Some(account) => lock_saved_account(account).await?,
        None => ACCOUNT_LOCK.lock().await,
    };
    let changed = save.is_some();
    let result = saved_account(save, repository, background.unwrap_or(false) && !changed).await?;
    if changed {
        let _ = app.emit("kavro-sync-connection-changed", ());
    }
    Ok(result)
}

async fn saved_account(
    save: Option<String>,
    repository: Option<String>,
    background: bool,
) -> Reply<Option<SavedGitHub>> {
    crate::credentials::with_keychain(background, move || {
        static CACHE: std::sync::Mutex<Option<SavedGitHub>> = std::sync::Mutex::new(None);
        let mut cache = CACHE.lock_recover();
        if save.is_none() && cache.is_some() {
            return Ok(cache.clone());
        }
        let entry = keyring::Entry::new("com.svendou.kavro.sync", "github")
            .map_err(|_| "无法访问系统凭据库")?;
        if let Some(value) = save {
            if value.is_empty() {
                match entry.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {
                        *cache = None;
                        return Ok(None);
                    }
                    Err(_) => return Err("无法清除 GitHub 令牌".into()),
                }
            }
            let repository = repository.ok_or("请先选择 GitHub 同步仓库")?;
            repo_url(&repository)?;
            let saved = SavedGitHub {
                token: value,
                repository: Some(repository),
            };
            let encoded = serde_json::to_string(&saved).map_err(|error| error.to_string())?;
            entry
                .set_password(&encoded)
                .map_err(|_| "无法保存 GitHub 令牌")?;
            *cache = Some(saved.clone());
            return Ok(Some(saved));
        }
        let result = match entry.get_password() {
            Ok(value) if value.starts_with('{') => serde_json::from_str(&value)
                .map(Some)
                .map_err(|_| "已保存的 GitHub 账户信息无效".into()),
            Ok(value) => Ok(Some(SavedGitHub {
                token: value,
                repository: None,
            })),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => {
                Err("无法读取已保存的 GitHub 令牌，请在同步设置中重新读取系统凭据".to_owned())
            }
        }?;
        *cache = result.clone();
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn sync_saved_passphrase(
    save: Option<String>,
    background: Option<bool>,
) -> Reply<Option<String>> {
    let background = background.unwrap_or(false) && save.is_none();
    crate::credentials::with_keychain(background, move || {
        static CACHE: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
        let mut cache = CACHE.lock_recover();
        if save.is_none() && cache.is_some() {
            return Ok(cache.clone());
        }
        let entry = keyring::Entry::new("com.svendou.kavro.sync", "passphrase")
            .map_err(|_| "无法访问系统凭据库")?;
        match save {
            Some(value) if value.is_empty() => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {
                    *cache = None;
                    Ok(None)
                }
                Err(_) => Err("无法从系统凭据库清除加密口令".into()),
            },
            Some(value) => {
                entry
                    .set_password(&value)
                    .map_err(|_| "无法将加密口令保存到系统凭据库")?;
                *cache = Some(value);
                Ok(None)
            }
            None => match entry.get_password() {
                Ok(value) => {
                    *cache = Some(value.clone());
                    Ok(Some(value))
                }
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(_) => Err("无法读取已保存的加密口令，请在同步设置中重新读取系统凭据".into()),
            },
        }
    })
    .await
}
