use std::{collections::HashMap, sync::Mutex};

use russh::ChannelMsg;
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};
use tokio::sync::oneshot;

use crate::{ssh::docker_id, Reply, Workspace};

#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, Stream>>);

struct Stream {
    window: String,
    session: String,
    _stop: oneshot::Sender<()>,
}

impl Streams {
    pub fn close_window(&self, label: &str) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, stream| stream.window != label);
    }

    pub fn close_session(&self, id: &str) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, stream| stream.session != id);
    }
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LogEvent {
    Output { bytes: Vec<u8> },
    Done,
    Failed { message: String },
}

#[tauri::command]
pub async fn docker_logs(
    id: String,
    object: String,
    lines: u16,
    state: State<'_, Workspace>,
) -> Reply<String> {
    let id_command = docker_id(&object)?;
    let limit = lines.clamp(1, 1000);
    state
        .remote(&id)?
        .exec(&format!("docker logs --tail {limit} {id_command} 2>&1"))
        .await
}

#[tauri::command]
pub async fn follow_docker_logs(
    id: String,
    object: String,
    lines: u16,
    events: Channel<LogEvent>,
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Workspace>,
    streams: State<'_, Streams>,
) -> Reply<String> {
    let object = docker_id(&object)?;
    let limit = lines.clamp(1, 1000);
    let command = format!("docker logs --follow --tail {limit} {object} 2>&1");
    let remote = state.remote(&id)?;
    let (stop, mut stopped) = oneshot::channel();
    let token = uuid::Uuid::new_v4().to_string();
    {
        let sessions = state.0.lock().unwrap_or_else(|e| e.into_inner());
        if !sessions.entries.contains_key(&id) || !sessions.windows.contains(window.label()) {
            return Err("SSH 会话已关闭".into());
        }
        streams.0.lock().unwrap_or_else(|e| e.into_inner()).insert(
            token.clone(),
            Stream {
                window: window.label().into(),
                session: id,
                _stop: stop,
            },
        );
    }
    let active = token.clone();
    tauri::async_runtime::spawn(async move {
        let channel = tokio::select! {
            result = remote.handle.channel_open_session() => Some(result),
            _ = &mut stopped => None,
        };
        let result = match channel {
            Some(Ok(mut channel)) => {
                let run = async {
                    channel
                        .exec(true, command)
                        .await
                        .map_err(|error| error.to_string())?;
                    while let Some(event) = channel.wait().await {
                        match event {
                            ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                                events
                                    .send(LogEvent::Output {
                                        bytes: data.to_vec(),
                                    })
                                    .map_err(|error| error.to_string())?;
                            }
                            ChannelMsg::Failure => return Err("远端拒绝读取日志".into()),
                            ChannelMsg::ExitStatus { exit_status } if exit_status != 0 => {
                                return Err(format!("日志命令已结束（退出码 {exit_status}）"));
                            }
                            ChannelMsg::Close => break,
                            _ => {}
                        }
                    }
                    Ok(())
                };
                let result =
                    tokio::select! { result = run => Some(result), _ = &mut stopped => None };
                let _ = channel.close().await;
                result
            }
            Some(Err(error)) => Some(Err(error.to_string())),
            None => None,
        };
        app.state::<Streams>().0.lock().unwrap_or_else(|e| e.into_inner()).remove(&active);
        match result {
            Some(Err(message)) => {
                let _ = events.send(LogEvent::Failed { message });
            }
            Some(Ok(())) => {
                let _ = events.send(LogEvent::Done);
            }
            None => {}
        }
    });
    Ok(token)
}

#[tauri::command]
pub fn stop_docker_logs(token: String, streams: State<'_, Streams>) {
    streams.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&token);
}

#[tauri::command]
pub async fn export_docker_logs(app: AppHandle, content: String) -> Reply<bool> {
    use tauri_plugin_dialog::DialogExt;
    if content.len() > 4 * 1024 * 1024 {
        return Err("日志超过 4 MiB".into());
    }
    let (send, receive) = oneshot::channel();
    app.dialog()
        .file()
        .set_file_name("kavro-container.log")
        .add_filter("日志", &["log"])
        .save_file(move |path| {
            let _ = send.send(path);
        });
    if let Some(path) = receive.await.map_err(|error| error.to_string())? {
        let path = path.into_path().map_err(|error| error.to_string())?;
        tokio::fs::write(path, content)
            .await
            .map_err(|error| error.to_string())?;
        return Ok(true);
    }
    Ok(false)
}
