use std::{collections::BTreeMap, fs, io::Write, sync::Mutex};

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::Reply;

type Settings = BTreeMap<String, Value>;

#[derive(Default)]
pub struct Config(Mutex<()>);

fn file(app: &AppHandle) -> Reply<std::path::PathBuf> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("config.json"))
        .map_err(|error| error.to_string())
}

fn valid_key(key: &str) -> bool {
    matches!(key, "kavro-hosts" | "kavro-layout" | "kavro-docker-launch")
        || ["kavro-host:", "kavro-group:", "kavro-command:"]
            .iter()
            .any(|prefix| key.starts_with(prefix))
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

fn write(path: &std::path::Path, values: &Settings) -> Reply<()> {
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
    let _guard = state.0.lock().unwrap();
    let path = file(&app)?;
    if let Some(values) = read(&path)? {
        return Ok(values);
    }
    legacy.retain(|key, _| valid_key(key));
    write(&path, &legacy)?;
    Ok(legacy)
}

#[tauri::command]
pub fn patch_config(
    app: AppHandle,
    state: tauri::State<'_, Config>,
    changes: Settings,
    deleted: Vec<String>,
) -> Reply<()> {
    let _guard = state.0.lock().unwrap();
    let path = file(&app)?;
    let mut values = read(&path)?.ok_or("配置文件尚未初始化")?;
    values.extend(changes.into_iter().filter(|(key, _)| valid_key(key)));
    for key in deleted {
        if valid_key(&key) {
            values.remove(&key);
        }
    }
    write(&path, &values)
}

#[tauri::command]
pub fn reveal_config(app: AppHandle) -> Reply<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(file(&app)?)
        .map_err(|error| error.to_string())
}
