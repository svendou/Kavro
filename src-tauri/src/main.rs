#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod credentials;
mod files;
mod ssh;
mod terminal;

use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{ipc::Channel, State};

type Reply<T> = Result<T, String>;
type Remotes = Mutex<HashMap<String, Arc<ssh::Remote>>>;

#[derive(Default)]
struct Workspace {
    terminals: Mutex<HashMap<String, terminal::Control>>,
    remotes: Remotes,
}

impl Workspace {
    fn remote(&self, id: &str) -> Reply<Arc<ssh::Remote>> {
        self.remotes
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| "SSH 会话已经关闭".into())
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum TerminalEvent {
    Output { bytes: Vec<u8> },
    Exit,
}

#[tauri::command]
async fn open_local(
    id: String,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    terminal::open_local(&id, cols, rows, events, &state)
}

#[tauri::command]
async fn open_ssh(
    id: String,
    host: ssh::Connection,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<ssh::OpenResult> {
    match ssh::Remote::connect(host).await? {
        Ok((remote, credential_warning)) => {
            terminal::open_ssh(&id, cols, rows, None, events, Arc::new(remote), &state).await?;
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
    cols: u16,
    rows: u16,
    container: Option<String>,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let remote = state.remote(&source)?;
    terminal::open_ssh(&id, cols, rows, container, events, remote, &state).await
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
fn close_terminal(id: String, state: State<'_, Workspace>) {
    let control = state.terminals.lock().unwrap().remove(&id);
    state.remotes.lock().unwrap().remove(&id);
    if let Some(control) = control {
        control.close();
    }
}

#[tauri::command]
async fn list_files(
    id: Option<String>,
    path: String,
    state: State<'_, Workspace>,
) -> Reply<files::Directory> {
    match id {
        Some(id) => files::list_remote(state.remote(&id)?.sftp().await?, &path).await,
        None => files::list_local(&path).await,
    }
}

#[tauri::command]
async fn transfer_file(
    id: String,
    local_dir: String,
    remote_dir: String,
    name: String,
    upload: bool,
    progress: Channel<files::Progress>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    files::transfer(
        state.remote(&id)?.sftp().await?,
        &local_dir,
        &remote_dir,
        &name,
        upload,
        progress,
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
        .manage(Workspace::default())
        .invoke_handler(tauri::generate_handler![
            open_local,
            open_ssh,
            forget_ssh_credential,
            split_ssh,
            terminal_input,
            terminal_resize,
            close_terminal,
            list_files,
            transfer_file,
            host_metrics,
            docker_list,
            docker_image_users,
            docker_action
        ])
        .run(tauri::generate_context!())
        .expect("could not start Kavro");
}
