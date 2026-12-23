use crate::lock::MutexExt;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::PathBuf,
    sync::{Mutex, OnceLock},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::Reply;

type Settings = BTreeMap<String, Value>;

#[derive(Default)]
pub struct Config {
    selected_path: Mutex<Option<PathBuf>>,
    editors: Mutex<BTreeSet<String>>,
    #[cfg(any(test, target_os = "windows"))]
    frames: Mutex<BTreeMap<String, Option<super::WindowBounds>>>,
}

impl Config {
    #[cfg(any(test, target_os = "windows"))]
    pub fn reset_frame(&self, label: &str, frame: Option<super::WindowBounds>) {
        // None means reset while maximized. A later normal frame can still be saved.
        self.frames.lock_recover().insert(label.into(), frame);
    }

    #[cfg(any(test, target_os = "windows"))]
    pub fn initial_frame(&self, label: &str, frame: super::WindowBounds) {
        self.reset_frame(label, Some(frame));
    }

    #[cfg(any(test, target_os = "windows"))]
    pub fn remember_frame(
        &self,
        label: &str,
        bounds: super::WindowBounds,
        backup: Option<PathBuf>,
    ) -> Reply<()> {
        let initial = self.frames.lock_recover().remove(label);
        if initial.is_none() || initial == Some(Some(bounds)) {
            return Ok(());
        }
        let selected = self.selected_path.lock_recover();
        let Some(path) = selected.as_ref() else {
            return Ok(());
        };
        let Some(mut values) = read(path)? else {
            return Ok(());
        };
        let prefs = values
            .entry("kavro-preferences".to_owned())
            .or_insert_with(|| serde_json::json!({}));
        let mode = prefs["windowMode"].as_str().unwrap_or("fit");
        if mode == "fixed"
            || (mode == "fit" && prefs["rememberOnResize"] == false)
            || !prefs.is_object()
        {
            return Ok(());
        }
        prefs["windowMode"] = Value::String("remember".into());
        let key = if label == "main" {
            "kavro-window-bounds"
        } else {
            "kavro-ssh-window-bounds"
        };
        values.insert(
            key.into(),
            serde_json::to_value(bounds).map_err(|e| e.to_string())?,
        );
        save_config(path, &values)?;
        if let Some(backup) = backup {
            write(&backup, &bounds)?;
        }
        Ok(())
    }

    pub fn window_destroyed(&self, window: &str) {
        #[cfg(any(test, target_os = "windows"))]
        self.frames.lock_recover().remove(window);
        self.finish_editing(window);
    }

    pub fn finish_editing(&self, window: &str) {
        self.editors.lock_recover().remove(window);
    }
}

#[tauri::command]
pub fn config_editing(window: tauri::Window, state: tauri::State<'_, Config>, editing: bool) {
    if editing {
        state
            .editors
            .lock_recover()
            .insert(window.label().to_owned());
    } else {
        state.finish_editing(window.label());
    }
}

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
        let account = std::env::var("USER").ok()?;
        if account.is_empty() || account.contains('/') {
            return None;
        }
        config.join(format!("user-{account}"))
    };
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    return None;
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        create_config_directory(&dir).ok()?;
        let target = dir.join("config.json");
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::MetadataExt;
            let uid = fs::metadata("/proc/self").ok()?.uid();
            let metadata = fs::symlink_metadata(&dir).ok()?;
            if !metadata.is_dir() || metadata.uid() != uid || metadata.mode() & 0o077 != 0 {
                return None;
            }
            if !target.exists() {
                let legacy = dir.parent()?.join("config.json");
                if fs::symlink_metadata(&legacy)
                    .is_ok_and(|metadata| metadata.is_file() && metadata.uid() == uid)
                {
                    if let Some(values) = read(&legacy).ok().flatten() {
                        write(&target, &values).ok()?;
                    }
                }
            }
        }
        tempfile::NamedTempFile::new_in(&dir).ok()?;
        Some(target)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigFields {
    snapshot_keys: Vec<String>,
    snapshot_prefixes: Vec<String>,
    local_keys: Vec<String>,
    local_prefixes: Vec<String>,
}

fn config_fields() -> &'static ConfigFields {
    static FIELDS: OnceLock<ConfigFields> = OnceLock::new();
    FIELDS.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/configFields.json"))
            .expect("embedded config field registry is valid")
    })
}

fn synced_key(key: &str) -> bool {
    let fields = config_fields();
    fields.snapshot_keys.iter().any(|name| name == key)
        || fields
            .snapshot_prefixes
            .iter()
            .any(|prefix| key.starts_with(prefix))
}

fn allowed_key(key: &str) -> bool {
    let fields = config_fields();
    synced_key(key)
        || fields.local_keys.iter().any(|name| name == key)
        || fields
            .local_prefixes
            .iter()
            .any(|prefix| key.starts_with(prefix))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigRevision {
    path: PathBuf,
    values: Settings,
    legacy_sync_target: Option<String>,
    sync_checkpoints: Settings,
}

fn legacy_sync_target(values: &Settings) -> Option<&str> {
    values.get("kavro-sync-target").and_then(Value::as_str)
}

fn synced_values(values: &Settings) -> Settings {
    values
        .iter()
        .filter(|(key, _)| synced_key(key))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

fn profile_ids(values: &Settings) -> BTreeSet<&str> {
    let mut ids: BTreeSet<_> = values
        .get("kavro-hosts")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|host| host.get("id").and_then(Value::as_str))
        .collect();
    for (key, value) in values {
        if let Some(id) = key.strip_prefix("kavro-host:") {
            if value.is_null() {
                ids.remove(id);
            } else {
                ids.insert(id);
            }
        }
    }
    ids
}

pub(crate) fn current_values(state: &Config) -> Reply<Settings> {
    let selected = state.selected_path.lock_recover();
    let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
    read(path)?.ok_or_else(|| "配置文件尚未初始化".into())
}

pub(crate) fn values_for_revision(state: &Config, expected: &ConfigRevision) -> Reply<Settings> {
    let selected = state.selected_path.lock_recover();
    let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
    let values = read(path)?.ok_or("配置文件尚未初始化")?;
    if *path != expected.path || synced_values(&values) != expected.values {
        return Err("本机配置已变化，请重新预览后同步".into());
    }
    Ok(values)
}

#[tauri::command]
pub fn read_config_revision(state: tauri::State<'_, Config>) -> Reply<ConfigRevision> {
    let selected = state.selected_path.lock_recover();
    let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
    let values = read(path)?.ok_or("配置文件尚未初始化")?;
    Ok(ConfigRevision {
        path: path.clone(),
        values: synced_values(&values),
        legacy_sync_target: legacy_sync_target(&values).map(str::to_owned),
        sync_checkpoints: values
            .into_iter()
            .filter(|(key, _)| {
                key == "kavro-sync-checkpoint" || key.starts_with("kavro-sync-checkpoint:")
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn restore_config(
    app: AppHandle,
    state: tauri::State<'_, Config>,
    snapshot: Settings,
    expected: ConfigRevision,
    automatic: bool,
    account: Option<crate::github::SavedGitHub>,
) -> Reply<bool> {
    if snapshot.keys().any(|key| !synced_key(key)) {
        return Err("同步文件含有无效字段".into());
    }
    let _account = match account.as_ref() {
        Some(expected) => Some(crate::github::lock_saved_account(expected).await?),
        None => None,
    };
    let removed_hosts = {
        let editors = state.editors.lock_recover();
        if automatic && !editors.is_empty() {
            return Ok(false);
        }
        let selected = state.selected_path.lock_recover();
        let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
        let mut values = read(path)?.ok_or("配置文件尚未初始化")?;
        if *path != expected.path
            || synced_values(&values) != expected.values
            || legacy_sync_target(&values) != expected.legacy_sync_target.as_deref()
        {
            return Err("本机配置已变化，请重新预览后恢复".into());
        }
        let removed: Vec<_> = profile_ids(&values)
            .difference(&profile_ids(&snapshot))
            .map(|id| (*id).to_owned())
            .collect();
        write(&path.with_file_name("config.backup.json"), &values)?;
        values.retain(|key, _| !synced_key(key));
        values.extend(snapshot);
        save_config(path, &values)?;
        removed
    };
    if !removed_hosts.is_empty() {
        let _ = app.emit("kavro-hosts-removed", removed_hosts);
    }
    Ok(true)
}

fn read(path: &std::path::Path) -> Reply<Option<Settings>> {
    if crate::storage::exists(path)? {
        return crate::storage::load(path)
            .map(Some)
            .ok_or_else(|| "配置库损坏或版本不兼容，已停止写入".into());
    }
    match fs::read(path) {
        Ok(data) => serde_json::from_slice(&data)
            .map(Some)
            .map_err(|error| format!("无法读取 config.json · {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn save_config(path: &std::path::Path, values: &Settings) -> Reply<()> {
    create_config_directory(path.parent().ok_or("无效目录")?).map_err(|e| e.to_string())?;
    crate::storage::mirror_config(path, values)?;
    write(path, values).map_err(|e| format!("SQLite 已保存，旧版回退文件更新失败 · {e}"))
}

#[test]
fn remember_only_changed_window() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    let config = Config::default();
    *config.selected_path.lock_recover() = Some(path.clone());
    let start = super::WindowBounds {
        width: 880,
        height: 600,
        position: Some(super::WindowPosition { x: 0, y: 0 }),
    };
    let moved = super::WindowBounds {
        position: Some(super::WindowPosition { x: 41, y: 48 }),
        ..start
    };
    for (enabled, frame, expected) in [
        (true, start, false),
        (true, moved, true),
        (false, moved, false),
    ] {
        let prefs = serde_json::json!({"windowMode":"fit","rememberOnResize":enabled});
        save_config(
            &path,
            &Settings::from([("kavro-preferences".into(), prefs)]),
        )
        .unwrap();
        config.initial_frame("main", moved);
        config.reset_frame("main", Some(start));
        config.finish_editing("main");
        let backup = dir.path().join(format!(
            "backup-{enabled}-{}.json",
            frame.position.unwrap().x
        ));
        config
            .remember_frame("main", frame, Some(backup.clone()))
            .unwrap();
        assert_eq!(backup.exists(), expected);
        let stored = read(&path).unwrap().unwrap();
        assert_eq!(stored.contains_key("kavro-window-bounds"), expected);
        if expected {
            assert_eq!(stored["kavro-window-bounds"]["position"]["x"], 41);
        }
        if enabled {
            config.reset_frame("main", None);
            config.remember_frame("main", moved, None).unwrap();
            assert_eq!(
                read(&path).unwrap().unwrap()["kavro-window-bounds"]["position"]["x"],
                41
            );
        }
    }
}

#[cfg(test)]
#[test]
fn migration_and_rollback() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    let values = Settings::from([("test".into(), Value::Bool(true))]);
    write(&path, &values).unwrap();
    save_config(&path, &read(&path).unwrap().unwrap()).unwrap();
    fs::write(&path, "{").unwrap();
    assert_eq!(read(&path).unwrap(), Some(values.clone()));
    save_config(&path, &values).unwrap();
    fs::rename(
        dir.path().join("config.sqlite"),
        dir.path().join("backup.sqlite"),
    )
    .unwrap();
    assert_eq!(read(&path).unwrap(), Some(values));
}

fn create_config_directory(folder: &std::path::Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(folder)
}

fn write(path: &std::path::Path, values: &impl Serialize) -> Reply<()> {
    let folder = path.parent().ok_or("无法找到配置目录")?;
    create_config_directory(folder).map_err(|error| error.to_string())?;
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
    let mut selected = state.selected_path.lock_recover();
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
    if !crate::storage::exists(&path)? {
        save_config(&path, &values)?;
    }
    *selected = Some(path);
    Ok(values)
}

#[tauri::command]
pub fn patch_config(
    app: AppHandle,
    state: tauri::State<'_, Config>,
    changes: Settings,
    deleted: Vec<String>,
    expected_path: Option<PathBuf>,
    expected_values: Option<Settings>,
) -> Reply<()> {
    let removed_hosts: Vec<_> = changes
        .iter()
        .filter_map(|(key, value)| {
            if value.is_null() {
                key.strip_prefix("kavro-host:").map(str::to_owned)
            } else {
                None
            }
        })
        .collect();
    {
        let selected = state.selected_path.lock_recover();
        let path = selected.as_ref().ok_or("配置文件尚未初始化")?;
        if expected_path
            .as_ref()
            .is_some_and(|expected| expected != path)
        {
            return Err("本机配置目录已变化，请重试".into());
        }
        let mut values = read(path)?.ok_or("配置文件尚未初始化")?;
        if expected_values.as_ref().is_some_and(|expected| {
            expected
                .iter()
                .any(|(key, value)| values.get(key).unwrap_or(&Value::Null) != value)
        }) {
            return Err("这项配置已在其他窗口更新或同步，请重新打开后再修改".into());
        }
        values.extend(changes.into_iter().filter(|(key, _)| allowed_key(key)));
        for key in deleted {
            if allowed_key(&key) {
                values.remove(&key);
            }
        }
        save_config(path, &values)?;
    }
    if !removed_hosts.is_empty() {
        let _ = app.emit("kavro-hosts-removed", removed_hosts);
    }
    Ok(())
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
        .selected_path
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
    reset: Option<bool>,
) -> Reply<Option<String>> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};
    let fallback = user_file(&app)?;
    let target = if reset.unwrap_or(false) {
        writable_install_config().unwrap_or(fallback.clone())
    } else {
        let (send, received) = tokio::sync::oneshot::channel();
        app.dialog().file().pick_folder(move |folder| {
            let _ = send.send(folder);
        });
        let Some(folder) = received.await.map_err(|error| error.to_string())? else {
            return Ok(None);
        };
        let folder = folder.into_path().map_err(|error| error.to_string())?;
        fs::canonicalize(folder)
            .map_err(|error| error.to_string())?
            .join("config.json")
    };
    let source = state
        .selected_path
        .lock()
        .unwrap()
        .clone()
        .ok_or("配置文件尚未初始化")?;
    if source == target
        || fs::canonicalize(&source)
            .ok()
            .is_some_and(|path| path == target)
    {
        return Ok(Some(source.to_string_lossy().into_owned()));
    }
    let before = read(&source)?.ok_or("找不到当前配置文件")?;
    let existing = read(&target)?;
    let mut overwrite = false;
    if existing.as_ref().is_some_and(|values| *values != before) {
        let (send, receive) = tokio::sync::oneshot::channel();
        app.dialog()
            .message("目标目录已有配置。请选择加载该配置，或先备份再用当前配置覆盖。")
            .title("选择用户数据目录")
            .buttons(MessageDialogButtons::YesNoCancelCustom(
                "加载已有配置".into(),
                "备份并覆盖".into(),
                "取消".into(),
            ))
            .show_with_result(move |result| {
                let _ = send.send(result);
            });
        match receive.await.map_err(|error| error.to_string())? {
            MessageDialogResult::Yes => {}
            MessageDialogResult::No => overwrite = true,
            MessageDialogResult::Custom(label) if label == "加载已有配置" => {}
            MessageDialogResult::Custom(label) if label == "备份并覆盖" => overwrite = true,
            _ => return Ok(None),
        }
    }
    let mut selected = state.selected_path.lock_recover();
    if selected.as_ref() != Some(&source) || read(&target)? != existing {
        return Err("配置目录已变化，请重新选择".into());
    }
    let current = read(&source)?.ok_or("找不到当前配置文件")?;
    if overwrite {
        write(
            &target.with_file_name(format!("config.backup-{}.json", uuid::Uuid::new_v4())),
            &existing,
        )?;
    }
    if overwrite || existing.is_none() {
        save_config(&target, &current)?;
    } else {
        let folder = target.parent().ok_or("无效的配置目录")?;
        tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
    }
    if !crate::storage::exists(&target)? {
        save_config(&target, &existing.ok_or("目标配置丢失")?)?;
    }
    let location = fallback.with_file_name("config-location.json");
    write(&location, &target)?;
    let text = target.to_string_lossy().into_owned();
    *selected = Some(target);
    Ok(Some(text))
}

#[tauri::command]
pub fn reveal_config(app: AppHandle, state: tauri::State<'_, Config>) -> Reply<()> {
    use tauri_plugin_opener::OpenerExt;
    let path = state
        .selected_path
        .lock()
        .unwrap()
        .clone()
        .ok_or("配置文件尚未初始化")?;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn local_backup(app: AppHandle, content: Option<String>) -> Reply<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    const LIMIT: u64 = 8 * 1024 * 1024;
    let picker = app.dialog().file().add_filter("Kavro 加密备份", &["kavro"]);
    let (send, receive) = tokio::sync::oneshot::channel();
    let callback = move |path| {
        let _ = send.send(path);
    };
    if content.is_some() {
        picker
            .set_file_name("Kavro-backup.kavro")
            .save_file(callback);
    } else {
        picker.pick_file(callback);
    }
    let Some(path) = receive.await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    if let Some(content) = content {
        if content.len() as u64 > LIMIT {
            return Err("备份超过 8 MiB".into());
        }
        let folder = path.parent().ok_or("找不到备份目录")?;
        let mut stage =
            tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
        stage
            .write_all(content.as_bytes())
            .map_err(|error| error.to_string())?;
        stage
            .as_file()
            .sync_all()
            .map_err(|error| error.to_string())?;
        stage.persist(path).map_err(|error| error.to_string())?;
        Ok(Some(String::new()))
    } else {
        use std::io::Read;
        let mut data = String::new();
        fs::File::open(path)
            .map_err(|error| error.to_string())?
            .take(LIMIT + 1)
            .read_to_string(&mut data)
            .map_err(|error| error.to_string())?;
        if data.len() as u64 > LIMIT {
            return Err("备份超过 8 MiB".into());
        }
        Ok(Some(data))
    }
}
