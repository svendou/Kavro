#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod credentials;
mod docker;
mod files;
mod github;
mod logs;
mod settings;
mod ssh;
mod terminal;

use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::Channel, AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

type Reply<T> = Result<T, String>;
struct Session {
    window: String,
    input: tokio::sync::mpsc::Sender<terminal::Input>,
    remote: Arc<ssh::Remote>,
}

#[derive(Default)]
struct SessionRegistry {
    windows: HashSet<String>,
    entries: HashMap<String, Session>,
}

#[derive(Default)]
struct Workspace(Mutex<SessionRegistry>);

impl Workspace {
    fn remote(&self, id: &str) -> Reply<Arc<ssh::Remote>> {
        self.0
            .lock()
            .unwrap()
            .entries
            .get(id)
            .map(|session| session.remote.clone())
            .ok_or_else(|| "SSH 会话已经关闭".into())
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum TerminalEvent {
    Output { bytes: Vec<u8> },
    Exit { normal: bool },
    Warning { message: String },
}

#[tauri::command]
async fn open_host_window(
    profile: String,
    app: AppHandle,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let profile = uuid::Uuid::parse_str(&profile).map_err(|_| "无效的 SSH 连接 ID")?;
    let label = format!("ssh-{}", uuid::Uuid::new_v4());
    let url = WebviewUrl::App("index.html".into());
    state.0.lock().unwrap().windows.insert(label.clone());
    let result = WebviewWindowBuilder::new(&app, &label, url)
        .title("Kavro")
        .initialization_script(format!("window.kavroInitialHost = '{profile}';"))
        .inner_size(1280.0, 800.0)
        .min_inner_size(820.0, 570.0)
        .center()
        .decorations(!cfg!(target_os = "windows"))
        .build();
    if let Err(error) = result {
        state.0.lock().unwrap().windows.remove(&label);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
fn can_install_update() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

#[tauri::command]
async fn read_ssh_credential(
    profile: String,
    identity: credentials::Identity,
) -> Reply<Option<String>> {
    credentials::read(profile, identity).await
}

#[tauri::command]
async fn has_ssh_credential(profile: String, identity: credentials::Identity) -> Reply<bool> {
    credentials::read(profile, identity)
        .await
        .map(|secret| secret.is_some())
}

#[tauri::command]
async fn save_ssh_credential(
    profile: String,
    identity: credentials::Identity,
    secret: String,
) -> Reply<()> {
    credentials::remember(profile, identity, secret).await
}

#[tauri::command]
async fn test_ssh(host: ssh::Connection) -> Reply<ssh::OpenResult> {
    match ssh::Remote::connect(host).await? {
        Ok(_) => Ok(ssh::OpenResult::Connected {
            credential_warning: None,
        }),
        Err(result) => Ok(result),
    }
}

#[tauri::command]
async fn open_ssh(
    id: String,
    host: ssh::Connection,
    enhanced: Option<bool>,
    log_directory: Option<String>,
    window: WebviewWindow,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<ssh::OpenResult> {
    match ssh::Remote::connect(host).await? {
        Ok((remote, credential_warning)) => {
            terminal::open_ssh(
                &id,
                cols,
                rows,
                None,
                enhanced.unwrap_or(true),
                log_directory,
                events,
                Arc::new(remote),
                window.label(),
                &state,
            )
            .await?;
            Ok(ssh::OpenResult::Connected { credential_warning })
        }
        Err(result) => Ok(result),
    }
}

#[tauri::command]
async fn forget_ssh_credential(profile: String) -> Reply<()> {
    credentials::forget(profile).await
}

#[tauri::command]
async fn split_ssh(
    id: String,
    source: String,
    enhanced: Option<bool>,
    log_directory: Option<String>,
    window: WebviewWindow,
    cols: u16,
    rows: u16,
    container: Option<String>,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let remote = state.remote(&source)?;
    terminal::open_ssh(
        &id,
        cols,
        rows,
        container,
        enhanced.unwrap_or(true),
        log_directory,
        events,
        remote,
        window.label(),
        &state,
    )
    .await
}

#[tauri::command]
async fn terminal_input(id: String, data: String, state: State<'_, Workspace>) -> Reply<()> {
    terminal::send(&id, terminal::Input::Write(data), &state)
}

#[tauri::command]
async fn terminal_resize(
    id: String,
    cols: u16,
    rows: u16,
    state: State<'_, Workspace>,
) -> Reply<()> {
    terminal::send(&id, terminal::Input::Resize(cols, rows), &state)
}

#[tauri::command]
fn close_terminal(id: String, state: State<'_, Workspace>, streams: State<'_, logs::Streams>) {
    state.0.lock().unwrap().entries.remove(&id);
    streams.close_session(&id);
}

#[tauri::command]
async fn list_files(
    id: Option<String>,
    path: String,
    timeout: Option<u16>,
    state: State<'_, Workspace>,
) -> Reply<files::Directory> {
    let read = async {
        match id {
            Some(id) => files::list_remote(state.remote(&id)?.sftp().await?, &path).await,
            None => files::list_local(&path).await,
        }
    };
    match timeout.unwrap_or(60).min(600) {
        0 => read.await,
        seconds => tokio::time::timeout(std::time::Duration::from_secs(seconds.into()), read)
            .await
            .map_err(|_| "读取文件目录超时".to_owned())?,
    }
}

#[tauri::command]
async fn transfer_file(
    id: String,
    local_dir: String,
    remote_dir: String,
    name: String,
    upload: bool,
    overwrite: bool,
    progress: Channel<files::Progress>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    files::transfer(
        state.remote(&id)?.sftp().await?,
        &local_dir,
        &remote_dir,
        &name,
        upload,
        overwrite,
        progress,
    )
    .await
}

#[tauri::command]
async fn change_file(
    id: Option<String>,
    directory: String,
    change: files::Change,
    state: State<'_, Workspace>,
) -> Reply<()> {
    match id {
        Some(id) => files::change(Some(state.remote(&id)?.sftp().await?), &directory, change).await,
        None => files::change(None, &directory, change).await,
    }
}

#[tauri::command]
async fn read_remote_text(
    id: String,
    directory: String,
    name: String,
    state: State<'_, Workspace>,
) -> Reply<String> {
    files::read_remote_text(state.remote(&id)?.sftp().await?, &directory, &name).await
}

#[tauri::command]
async fn save_remote_text(
    id: String,
    directory: String,
    name: String,
    previous: String,
    text: String,
    state: State<'_, Workspace>,
) -> Reply<()> {
    files::save_remote_text(
        state.remote(&id)?.sftp().await?,
        &directory,
        &name,
        &previous,
        &text,
    )
    .await
}

#[tauri::command]
async fn host_metrics(id: String, state: State<'_, Workspace>) -> Reply<ssh::Metrics> {
    state.remote(&id)?.metrics().await
}

#[tauri::command]
async fn docker_list(
    id: String,
    images: bool,
    state: State<'_, Workspace>,
) -> Reply<Vec<serde_json::Value>> {
    state.remote(&id)?.docker_list(images).await
}

#[tauri::command]
fn docker_run_preview(image: String, options: docker::RunOptions) -> Reply<String> {
    docker::run_command(&image, options)
}

#[tauri::command]
async fn docker_run(
    id: String,
    image: String,
    options: docker::RunOptions,
    state: State<'_, Workspace>,
) -> Reply<String> {
    let command = docker::run_command(&image, options)?;
    state.remote(&id)?.exec(&command).await
}

#[tauri::command]
async fn docker_image_users(
    id: String,
    object: String,
    state: State<'_, Workspace>,
) -> Reply<Vec<String>> {
    state.remote(&id)?.docker_image_users(&object).await
}

#[tauri::command]
async fn docker_action(
    id: String,
    action: String,
    object: String,
    force: bool,
    volumes: bool,
    state: State<'_, Workspace>,
) -> Reply<String> {
    state
        .remote(&id)?
        .docker_action(&action, &object, force, volumes)
        .await
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let window = app
                .get_webview_window("main")
                .or_else(|| app.webview_windows().into_values().next());
            if let Some(window) = window {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Workspace::default())
        .manage(settings::Config::default())
        .manage(logs::Streams::default())
        .setup(|app| {
            app.state::<Workspace>()
                .0
                .lock()
                .unwrap()
                .windows
                .insert("main".into());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                let state = window.state::<Workspace>();
                let mut sessions = state.0.lock().unwrap();
                sessions.windows.remove(window.label());
                sessions
                    .entries
                    .retain(|_, session| session.window != window.label());
                window.state::<logs::Streams>().close_window(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_host_window,
            settings::load_config,
            settings::patch_config,
            settings::reveal_config,
            settings::config_path,
            settings::choose_config_location,
            settings::restore_config,
            github::github_read,
            github::github_write,
            github::github_device_start,
            github::github_device_poll,
            can_install_update,
            read_ssh_credential,
            has_ssh_credential,
            save_ssh_credential,
            test_ssh,
            open_ssh,
            forget_ssh_credential,
            split_ssh,
            terminal_input,
            terminal_resize,
            close_terminal,
            list_files,
            transfer_file,
            change_file,
            read_remote_text,
            save_remote_text,
            host_metrics,
            docker_list,
            logs::docker_logs,
            logs::follow_docker_logs,
            logs::stop_docker_logs,
            logs::export_docker_logs,
            docker_run,
            docker_run_preview,
            docker_image_users,
            docker_action
        ])
        .run(tauri::generate_context!())
        .expect("could not start Kavro");
}
