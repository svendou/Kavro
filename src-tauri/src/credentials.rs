use crate::lock::MutexExt;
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

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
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

const SSH_SERVICE: &str = "com.svendou.kavro.ssh";
const DB_SERVICE: &str = "com.svendou.kavro.database";

fn entry(profile: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SSH_SERVICE, profile)
}

fn database_entry(profile: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(DB_SERVICE, profile)
}

#[tauri::command]
pub async fn read_db_credential(
    profile: String,
    background: Option<bool>,
) -> Reply<Option<String>> {
    with_keychain(background.unwrap_or(false), move || {
        match database_entry(&profile).and_then(|entry| entry.get_password()) {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(storage_error("无法访问数据库凭据，请在应用中授权后重试")),
        }
    })
    .await
}

#[tauri::command]
pub async fn save_db_credential(profile: String, secret: String) -> Reply<()> {
    with_keychain(false, move || {
        database_entry(&profile)
            .and_then(|entry| entry.set_password(&secret))
            .map_err(|_| storage_error("系统凭据库不可用，数据库密码未保存"))
    })
    .await
}

#[tauri::command]
pub async fn forget_db_credential(profile: String) -> Reply<()> {
    with_keychain(false, move || {
        match database_entry(&profile).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(storage_error(
                "无法清除数据库凭据，请检查系统凭据库是否已解锁",
            )),
        }
    })
    .await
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

fn read_legacy_record(profile: &str) -> Reply<Option<Record>> {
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

#[cfg(not(target_os = "macos"))]
fn store_record(profile: &str, record: &Record) -> Reply<()> {
    let value = serde_json::to_string(record).map_err(|_| "无法保存 SSH 凭据")?;
    entry(profile)
        .and_then(|entry| entry.set_password(&value))
        .map_err(|_| storage_error("系统凭据库不可用，凭据未保存"))
}

type Passwords = BTreeMap<String, Record>;

type BatchResult = (Vec<String>, Vec<String>);

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos::Store;

#[cfg(not(target_os = "macos"))]
struct Store;

#[cfg(not(target_os = "macos"))]
impl Store {
    fn open() -> Reply<Self> {
        Ok(Self)
    }

    fn read(&self, profile: &str) -> Reply<Option<Record>> {
        read_legacy_record(profile)
    }

    fn remember(self, profile: String, record: Record) -> Reply<()> {
        store_record(&profile, &record)
    }

    fn forget(self, profile: &str) -> Reply<()> {
        forget_legacy_record(profile)
    }

    fn restore(self, passwords: Passwords) -> Reply<BatchResult> {
        let mut saved = Vec::new();
        let mut failed = Vec::new();
        for (id, record) in passwords {
            let unchanged = self
                .read(&id)
                .is_ok_and(|current| current.as_ref() == Some(&record));
            if unchanged || store_record(&id, &record).is_ok() {
                saved.push(id);
            } else {
                failed.push(id);
            }
        }
        Ok((saved, failed))
    }
}

fn forget_legacy_record(profile: &str) -> Reply<()> {
    match entry(profile).and_then(|entry| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("无法清除系统凭据，请检查系统凭据库是否已解锁".into()),
    }
}

pub async fn read(profile: String, identity: Identity, background: bool) -> Reply<Option<String>> {
    with_keychain(background, move || {
        Ok(Store::open()?
            .read(&profile)?
            .filter(|record| matches_identity(&record.identity, &identity))
            .map(|record| record.secret))
    })
    .await
}

pub async fn remember(profile: String, identity: Identity, secret: String) -> Reply<()> {
    with_keychain(false, move || {
        Store::open()?.remember(profile, Record { identity, secret })
    })
    .await
}

pub async fn forget(profile: String) -> Reply<()> {
    with_keychain(false, move || Store::open()?.forget(&profile)).await
}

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
    if profiles.is_empty() {
        return Ok(CollectedPasswords {
            passwords: Passwords::new(),
            failed: 0,
        });
    }
    with_keychain(!authorize.unwrap_or(false), move || {
        let store = match Store::open() {
            Ok(store) => store,
            Err(_) => {
                return Ok(CollectedPasswords {
                    passwords: Passwords::new(),
                    failed: profiles.len(),
                })
            }
        };
        let mut passwords = Passwords::new();
        let mut failed = 0;
        for (id, identity) in profiles {
            let current = match store.read(&id) {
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
    let mut matching = passwords;
    let total = matching.len();
    matching.retain(|id, record| {
        !record.secret.is_empty() && profiles.get(id) == Some(&record.identity)
    });
    let skipped = total - matching.len();
    if matching.is_empty() {
        return Ok(RestoredPasswords {
            saved: 0,
            failed: Vec::new(),
            skipped,
        });
    }

    let (saved, failed) = with_keychain(!authorize.unwrap_or(false), move || {
        Store::open()?.restore(matching)
    })
    .await?;
    let mut sessions = workspace.0.lock_recover();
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
