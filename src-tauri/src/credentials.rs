use serde::{Deserialize, Serialize};

use crate::Reply;

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub fingerprint: Option<String>,
    #[serde(alias = "key_file")]
    pub key_file: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Record {
    identity: Identity,
    secret: String,
}

fn storage_error(message: &str) -> String {
    if cfg!(target_os = "linux") {
        format!("{message}。请确认当前桌面会话已启动并解锁 Secret Service（如 GNOME Keyring 或 KWallet）。")
    } else {
        message.to_owned()
    }
}

fn entry(profile: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new("com.svendou.kavro.ssh", profile)
}

pub async fn read(profile: String, identity: Identity) -> Reply<Option<String>> {
    tokio::task::spawn_blocking(move || {
        let value = match entry(&profile).and_then(|entry| entry.get_password()) {
            Ok(value) => value,
            Err(keyring::Error::NoEntry) => return Ok(None),
            Err(_) => return Err(storage_error("无法访问系统凭据库，请输入凭据连接")),
        };
        Ok(serde_json::from_str::<Record>(&value)
            .ok()
            .filter(|record| {
                let mut expected = record.identity.clone();
                if expected.fingerprint.is_none() {
                    expected.fingerprint = identity.fingerprint.clone();
                }
                expected == identity
            })
            .map(|record| record.secret))
    })
    .await
    .map_err(|_| "读取系统凭据失败".to_owned())?
}

pub async fn remember(profile: String, identity: Identity, secret: String) -> Reply<()> {
    tokio::task::spawn_blocking(move || {
        let value = serde_json::to_string(&Record { identity, secret })
            .map_err(|_| "无法保存 SSH 凭据".to_owned())?;
        entry(&profile)
            .and_then(|entry| entry.set_password(&value))
            .map_err(|_| storage_error("系统凭据库不可用，凭据未保存"))
    })
    .await
    .map_err(|_| "系统凭据保存失败".to_owned())?
}

pub async fn forget(profile: String) -> Reply<()> {
    tokio::task::spawn_blocking(move || {
        match entry(&profile).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法清除系统凭据，请检查系统凭据库是否已解锁".into()),
        }
    })
    .await
    .map_err(|_| "清除系统凭据失败".to_owned())?
}
