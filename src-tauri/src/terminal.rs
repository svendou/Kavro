use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use russh::ChannelMsg;
use std::{
    io::{Read, Write},
    sync::{mpsc, Arc},
    thread,
};
use tauri::ipc::Channel;
use tokio::sync::mpsc as async_mpsc;

use crate::{
    ssh::{docker_id, Remote},
    Reply, TerminalEvent, Workspace,
};

pub enum Input {
    Write(String),
    Resize(u16, u16),
}

pub enum Control {
    Local {
        input: mpsc::SyncSender<Input>,
        child: Box<dyn portable_pty::ChildKiller + Send + Sync>,
    },
    Remote(async_mpsc::Sender<Input>),
}

impl Control {
    pub fn close(self) {
        if let Self::Local { mut child, .. } = self {
            let _ = child.kill();
        }
    }
}

pub fn send(id: &str, input: Input, state: &Workspace) -> Reply<()> {
    let terminals = state.terminals.lock().unwrap();
    let control = terminals.get(id).ok_or_else(|| "终端已关闭".to_owned())?;
    let result = match control {
        Control::Local { input: tx, .. } => tx.try_send(input).map_err(|error| error.to_string()),
        Control::Remote(tx) => tx.try_send(input).map_err(|error| error.to_string()),
    };
    result
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn local_shell() -> CommandBuilder {
    #[cfg(target_os = "windows")]
    let mut command = CommandBuilder::new("powershell.exe");
    #[cfg(target_os = "windows")]
    command.arg("-NoLogo");
    #[cfg(not(target_os = "windows"))]
    let command = {
        let mut shell =
            CommandBuilder::new(std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
        shell.env("TERM", "xterm-256color");
        shell
    };
    command
}

pub fn open_local(
    id: &str,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    state: &Workspace,
) -> Reply<()> {
    let mut terminals = state.terminals.lock().unwrap();
    if terminals.contains_key(id) {
        return Err("终端 ID 已存在".into());
    }
    let pair = native_pty_system()
        .openpty(pty_size(cols, rows))
        .map_err(|error| error.to_string())?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let mut writer = pair
        .master
        .take_writer()
        .map_err(|error| error.to_string())?;
    let mut child = pair
        .slave
        .spawn_command(local_shell())
        .map_err(|error| error.to_string())?;
    drop(pair.slave);
    let (tx, rx) = mpsc::sync_channel(128);
    terminals.insert(
        id.into(),
        Control::Local {
            input: tx,
            child: child.clone_killer(),
        },
    );

    thread::spawn(move || {
        let mut buffer = [0u8; 16384];
        while let Ok(length) = reader.read(&mut buffer) {
            if length == 0
                || events
                    .send(TerminalEvent::Output {
                        bytes: buffer[..length].to_vec(),
                    })
                    .is_err()
            {
                break;
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        let _ = events.send(TerminalEvent::Exit);
    });
    thread::spawn(move || {
        for input in rx {
            match input {
                Input::Write(data) => {
                    if writer
                        .write_all(data.as_bytes())
                        .and_then(|_| writer.flush())
                        .is_err()
                    {
                        break;
                    }
                }
                Input::Resize(cols, rows) => {
                    let _ = pair.master.resize(pty_size(cols, rows));
                }
            }
        }
    });
    Ok(())
}

async fn wait_for_ssh_reply(
    channel: &mut russh::Channel<russh::client::Msg>,
    events: &Channel<TerminalEvent>,
    rejection: &str,
) -> Reply<()> {
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Success => return Ok(()),
            ChannelMsg::Failure | ChannelMsg::Close | ChannelMsg::Eof => break,
            ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                events
                    .send(TerminalEvent::Output {
                        bytes: data.to_vec(),
                    })
                    .map_err(|error| error.to_string())?;
            }
            _ => {}
        }
    }
    Err(rejection.to_owned())
}

const BASH_CWD_SETUP: &str = r#"
kavro_report_cwd() {
  local LC_ALL=C path=$PWD escaped= char hex index
  for ((index=0; index < ${#path}; index++)); do
    char=${path:index:1}
    case "$char" in
      [a-zA-Z0-9._~/-]) escaped+=$char ;;
      *) printf -v hex '%%%02X' "'$char"; escaped+=$hex ;;
    esac
  done
  printf '\033]7;file://localhost%s\007' "$escaped"
}
kavro_report_cwd
"#;

pub async fn open_ssh(
    id: &str,
    cols: u16,
    rows: u16,
    container: Option<String>,
    events: Channel<TerminalEvent>,
    remote: Arc<Remote>,
    state: &Workspace,
) -> Reply<()> {
    let container = container.as_deref().map(docker_id).transpose()?;
    let connect = async {
        let mut channel = remote
            .handle
            .channel_open_session()
            .await
            .map_err(|error| error.to_string())?;
        channel
            .request_pty(
                true,
                "xterm-256color",
                cols.max(1).into(),
                rows.max(1).into(),
                0,
                0,
                &[],
            )
            .await
            .map_err(|error| error.to_string())?;
        wait_for_ssh_reply(&mut channel, &events, "目标主机拒绝分配 SSH 终端").await?;
        if let Some(container) = container {
            let command = format!("docker exec -it {container} sh -c 'command -v bash >/dev/null && exec bash; exec sh'");
            channel
                .exec(true, command)
                .await
                .map_err(|error| error.to_string())?;
        } else if remote.uses_bash().await {
            let setup = crate::docker::quote(BASH_CWD_SETUP);
            channel
                .exec(
                    true,
                    format!("export PROMPT_COMMAND={setup}; exec bash -il"),
                )
                .await
                .map_err(|error| error.to_string())?;
        } else {
            channel
                .request_shell(true)
                .await
                .map_err(|error| error.to_string())?;
        }
        wait_for_ssh_reply(&mut channel, &events, "目标主机拒绝启动 SSH Shell").await?;
        Ok::<_, String>(channel)
    };
    let mut channel = tokio::time::timeout(std::time::Duration::from_secs(15), connect)
        .await
        .map_err(|_| "SSH 终端启动超时".to_owned())??;

    let (tx, mut rx) = async_mpsc::channel(128);
    {
        let mut terminals = state.terminals.lock().unwrap();
        if terminals.contains_key(id) {
            return Err("终端 ID 已存在".into());
        }
        state.remotes.lock().unwrap().insert(id.into(), remote);
        terminals.insert(id.into(), Control::Remote(tx));
    }
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                item = rx.recv() => match item {
                    Some(Input::Write(data)) => {
                        if channel.data_bytes(data.into_bytes()).await.is_err() { break; }
                    }
                    Some(Input::Resize(cols, rows)) => {
                        if channel.window_change(cols.max(1).into(), rows.max(1).into(), 0, 0).await.is_err() { break; }
                    }
                    None => break,
                },
                message = channel.wait() => match message {
                    Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                        if events.send(TerminalEvent::Output { bytes: data.to_vec() }).is_err() { break; }
                    }
                    None | Some(ChannelMsg::Close) => break,
                    _ => {}
                },
            }
        }
        let _ = channel.close().await;
        let _ = events.send(TerminalEvent::Exit);
    });
    Ok(())
}
