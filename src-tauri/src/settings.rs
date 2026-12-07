use std::{collections::BTreeMap, fs, io::Write, path::PathBuf, sync::Mutex};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::Reply;

type Settings = BTreeMap<String, Value>;

#[derive(Default)]
pub struct Config(Mutex<Option<PathBuf>>);

fn user_file(app: &AppHandle) -> Reply<PathBuf> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("config.json"))
        .map_err(|error| error.to_string())
}

fn writable_install_config() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let dir = {
        let executable = std::env::current_exe().ok()?;
        let account = std::env::var("USERNAME").ok()?;
        if account.is_empty() || account.contains(['/', '\\', ':']) || account.ends_with(['.', ' '])
        {
            return None;
        }
        let config = executable.parent()?.join("config");
        if !config.is_dir() {
            return None;
        }
        config.join(format!("user-{account}"))
    };
    #[cfg(target_os = "linux")]
    let dir = {
        let executable = std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .or_else(|| std::env::current_exe().ok())?;
        let config = executable.parent()?.join("config");
        if !config.is_dir() {
            return None;
        }
        config
    };
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    return None;
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        fs::create_dir_all(&dir).ok()?;
        tempfile::NamedTempFile::new_in(&dir).ok()?;
        Some(dir.join("config.json"))
    }
}

fn synced_key(key: &str) -> bool {
    matches!(
        key,
        "kavro-hosts" | "kavro-layout" | "kavro-docker-launch" | "kavro-preferences"
    ) || [
        "kavro-host:",
        "kavro-group:",
        "kavro-command:",
        "kavro-command-folder:",
    ]
    .iter()
    .any(|prefix| key.starts_with(prefix))
}

fn allowed_key(key: &str) -> bool {
    synced_key(key) || key == "kavro-sync-target"
}

#[tauri::command]
pub fn restore_config(state: tauri::State<'_, Config>, snapshot: Settings) -> Reply<()> {
    if snapshot.keys().any(|key| !synced_key(key)) {
        return Err("同步文件含有无效字段".into());
    }
    let selected = state.0.lock().unwrap();
    let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
    let mut values = read(path)?.ok_or("配置文件尚未初始化")?;
    write(&path.with_file_name("config.backup.json"), &values)?;
    values.retain(|key, _| !synced_key(key));
    values.extend(snapshot);
    write(path, &values)
}

fn read(path: &std::path::Path) -> Reply<Option<Settings>> {
    match fs::read(path) {
        Ok(data) => serde_json::from_slice(&data)
            .map(Some)
            .map_err(|error| format!("无法读取 config.json · {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn write(path: &std::path::Path, values: &impl Serialize) -> Reply<()> {
    let folder = path.parent().ok_or("无法找到配置目录")?;
    fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
    serde_json::to_writer_pretty(&mut temp, values).map_err(|error| error.to_string())?;
    temp.write_all(b"\n").map_err(|error| error.to_string())?;
    temp.as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    temp.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn load_config(
    app: AppHandle,
    state: tauri::State<'_, Config>,
    mut legacy: Settings,
) -> Reply<Settings> {
    let mut selected = state.0.lock().unwrap();
    let fallback = user_file(&app)?;
    let path = selected
        .clone()
        .or(load_config_location(&fallback)?)
        .or_else(writable_install_config)
        .unwrap_or_else(|| fallback.clone());
    let values = if let Some(values) = read(&path)? {
        values
    } else {
        if path != fallback {
            if let Some(values) = read(&fallback)? {
                legacy = values;
            }
        }
        legacy.retain(|key, _| allowed_key(key));
        write(&path, &legacy)?;
        legacy
    };
    *selected = Some(path);
    Ok(values)
}

#[tauri::command]
pub fn patch_config(
    state: tauri::State<'_, Config>,
    changes: Settings,
    deleted: Vec<String>,
) -> Reply<()> {
    let selected = state.0.lock().unwrap();
    let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
    let mut values = read(path)?.ok_or("配置文件尚未初始化")?;
    values.extend(changes.into_iter().filter(|(key, _)| allowed_key(key)));
    for key in deleted {
        if allowed_key(&key) {
            values.remove(&key);
        }
    }
    write(path, &values)
}

fn load_config_location(fallback: &std::path::Path) -> Reply<Option<PathBuf>> {
    match fs::read(fallback.with_file_name("config-location.json")) {
        Ok(data) => serde_json::from_slice::<PathBuf>(&data)
            .map(Some)
            .map_err(|error| error.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn config_path(state: tauri::State<'_, Config>) -> Reply<String> {
    state
        .0
        .lock()
        .unwrap()
        .as_ref()
        .map(|path| path.to_string_lossy().into_owned())
        .ok_or("配置文件尚未初始化".into())
}

#[tauri::command]
pub async fn choose_config_location(
    app: AppHandle,
    state: tauri::State<'_, Config>,
) -> Reply<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let (send, received) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = send.send(folder);
    });
    let Some(folder) = received.await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let folder = folder.into_path().map_err(|error| error.to_string())?;
    let folder = fs::canonicalize(folder).map_err(|error| error.to_string())?;
    let mut selected = state.0.lock().unwrap();
    let source = selected.as_ref().ok_or("配置文件尚未初始化")?;
    let target = folder.join("config.json");
    if fs::canonicalize(source)
        .ok()
        .is_some_and(|path| path == target)
    {
        return Ok(Some(source.to_string_lossy().into_owned()));
    }
    let current = read(source)?.ok_or("找不到当前配置文件")?;
    if let Some(existing) = read(&target)? {
        if current != existing {
            return Err("该目录已有不同的 config.json，请选择其他目录".into());
        }
        tempfile::NamedTempFile::new_in(&folder).map_err(|error| error.to_string())?;
    } else {
        write(&target, &current)?;
    }
    let location = user_file(&app)?.with_file_name("config-location.json");
    write(&location, &target)?;
    let text = target.to_string_lossy().into_owned();
    *selected = Some(target);
    Ok(Some(text))
}

#[tauri::command]
pub fn reveal_config(app: AppHandle, state: tauri::State<'_, Config>) -> Reply<()> {
    use tauri_plugin_opener::OpenerExt;
    let path = state
        .0
        .lock()
        .unwrap()
        .clone()
        .ok_or("配置文件尚未初始化")?;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|error| error.to_string())
}
