use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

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
pub struct Record {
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

// Keychain interaction mode applies to the process. Serialize our Keychain calls
// so a background read cannot suppress a concurrent user-initiated operation.
pub async fn with_keychain<T: Send + 'static>(
    background: bool,
    operation: impl FnOnce() -> Reply<T> + Send + 'static,
) -> Reply<T> {
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        let _serial = {
            static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
            LOCK.lock().map_err(|_| "系统凭据库操作失败")?
        };
        #[cfg(target_os = "macos")]
        let _interaction = {
            use security_framework::os::macos::keychain::SecKeychain;
            if background
                && SecKeychain::user_interaction_allowed().map_err(|_| "无法检查钥匙串授权")?
            {
                Some(SecKeychain::disable_user_interaction().map_err(|_| "无法静默访问钥匙串")?)
            } else {
                None
            }
        };
        let _ = background;
        operation()
    })
    .await
    .map_err(|_| "系统凭据库操作失败".to_owned())?
}

fn read_record(profile: &str) -> Reply<Option<Record>> {
    let value = match entry(profile).and_then(|entry| entry.get_password()) {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(_) => return Err(storage_error("无法访问系统凭据库，请在应用中授权后重试")),
    };
    Ok(serde_json::from_str(&value).ok())
}

fn matches_identity(saved: &Identity, active: &Identity) -> bool {
    let mut expected = saved.clone();
    if expected.fingerprint.is_none() {
        expected.fingerprint = active.fingerprint.clone();
    }
    expected == *active
}

fn store_record(profile: &str, record: &Record) -> Reply<()> {
    let value = serde_json::to_string(record).map_err(|_| "无法保存 SSH 凭据")?;
    entry(profile)
        .and_then(|entry| entry.set_password(&value))
        .map_err(|_| storage_error("系统凭据库不可用，凭据未保存"))
}

pub async fn read(profile: String, identity: Identity, background: bool) -> Reply<Option<String>> {
    with_keychain(background, move || {
        Ok(read_record(&profile)?
            .filter(|record| matches_identity(&record.identity, &identity))
            .map(|record| record.secret))
    })
    .await
}

pub async fn remember(profile: String, identity: Identity, secret: String) -> Reply<()> {
    with_keychain(false, move || {
        store_record(&profile, &Record { identity, secret })
    })
    .await
}

pub async fn forget(profile: String) -> Reply<()> {
    with_keychain(false, move || {
        match entry(&profile).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法清除系统凭据，请检查系统凭据库是否已解锁".into()),
        }
    })
    .await
}

type Passwords = BTreeMap<String, Record>;

fn password_profiles(settings: &BTreeMap<String, Value>) -> BTreeMap<String, Identity> {
    let mut hosts = BTreeMap::new();
    if let Some(legacy) = settings.get("kavro-hosts").and_then(Value::as_array) {
        for host in legacy {
            if let Some(id) = host.get("id").and_then(Value::as_str) {
                hosts.insert(id.to_owned(), host);
            }
        }
    }
    for (key, host) in settings {
        if let Some(id) = key.strip_prefix("kavro-host:") {
            hosts.insert(id.to_owned(), host);
        }
    }
    hosts
        .into_iter()
        .filter_map(|(id, host)| {
            if host.get("id").and_then(Value::as_str) != Some(&id)
                || host.get("agent").and_then(Value::as_bool) == Some(true)
            {
                return None;
            }
            let mut identity = serde_json::from_value::<Identity>(host.clone()).ok()?;
            identity.hostname = identity.hostname.trim().to_owned();
            identity.username = identity.username.trim().to_owned();
            identity.key_file = identity.key_file.filter(|path| !path.trim().is_empty());
            (identity.key_file.is_none()).then_some((id, identity))
        })
        .collect()
}

#[derive(Serialize)]
pub struct CollectedPasswords {
    passwords: Passwords,
    failed: usize,
}

#[derive(Serialize)]
pub struct RestoredPasswords {
    saved: usize,
    failed: Vec<String>,
    skipped: usize,
}

#[tauri::command]
pub async fn collect_sync_passwords(
    state: tauri::State<'_, crate::settings::Config>,
    expected: crate::settings::ConfigRevision,
    authorize: Option<bool>,
) -> Reply<CollectedPasswords> {
    let profiles = password_profiles(&crate::settings::values_for_revision(&state, &expected)?);
    with_keychain(!authorize.unwrap_or(false), move || {
        let mut passwords = Passwords::new();
        let mut failed = 0;
        for (id, identity) in profiles {
            let current = match read_record(&id) {
                Ok(current) => current,
                Err(_) => {
                    failed += 1;
                    continue;
                }
            };
            if let Some(record) = current.filter(|record| {
                !record.secret.is_empty() && matches_identity(&record.identity, &identity)
            }) {
                passwords.insert(
                    id,
                    Record {
                        identity,
                        secret: record.secret,
                    },
                );
            }
        }
        Ok(CollectedPasswords { passwords, failed })
    })
    .await
}

#[tauri::command]
pub fn match_sync_passwords(
    snapshot: BTreeMap<String, Value>,
    mut passwords: Passwords,
) -> Passwords {
    let profiles = password_profiles(&snapshot);
    passwords.retain(|id, record| {
        !record.secret.is_empty() && profiles.get(id) == Some(&record.identity)
    });
    passwords
}

#[tauri::command]
pub async fn restore_sync_passwords(
    passwords: Passwords,
    authorize: Option<bool>,
    state: tauri::State<'_, crate::settings::Config>,
    workspace: tauri::State<'_, crate::Workspace>,
) -> Reply<RestoredPasswords> {
    let profiles = password_profiles(&crate::settings::current_values(&state)?);
    let (saved, failed, skipped) = with_keychain(!authorize.unwrap_or(false), move || {
        let mut saved = Vec::new();
        let mut failed = Vec::new();
        let mut skipped = 0;
        for (id, record) in passwords {
            if record.secret.is_empty() || profiles.get(&id) != Some(&record.identity) {
                skipped += 1;
                continue;
            }
            let unchanged = read_record(&id).is_ok_and(|current| {
                current.is_some_and(|current| {
                    current.identity == record.identity && current.secret == record.secret
                })
            });
            if unchanged || store_record(&id, &record).is_ok() {
                saved.push(id);
            } else {
                failed.push(id);
            }
        }
        Ok((saved, failed, skipped))
    })
    .await?;
    let mut sessions = workspace.0.lock().unwrap();
    let count = saved.len();
    for id in saved {
        sessions.invalidate_credentials(id);
    }
    Ok(RestoredPasswords {
        saved: count,
        failed,
        skipped,
    })
}
