use russh::ChannelMsg;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::{io::AsyncWriteExt, sync::mpsc as async_mpsc};

use crate::{
    ssh::{docker_id, Remote},
    Reply, Session, TerminalEvent, Workspace, EXIT_GRACE, EXIT_INTERRUPT_DELAY,
};

pub enum Input {
    Write(String),
    Resize(u16, u16),
}

pub async fn send(id: &str, input: Input, state: &Workspace) -> Reply<()> {
    let sender = state
        .0
        .lock()
        .unwrap()
        .entries
        .get(id)
        .filter(|session| !*session.shutdown.borrow())
        .map(|session| session.input.clone())
        .ok_or("终端已关闭")?;
    sender.send(input).await.map_err(|_| "终端已关闭".to_owned())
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
if [[ -r /etc/bash.bashrc ]]; then . /etc/bash.bashrc; fi
if [[ -r "$HOME/.bashrc" ]]; then . "$HOME/.bashrc"; fi
kavro_report_cwd() {
  local kavro_status=$?
  local LC_ALL=C path=$PWD escaped= char hex index
  for ((index=0; index < ${#path}; index++)); do
    char=${path:index:1}
    case "$char" in
      [a-zA-Z0-9._~/-]) escaped+=$char ;;
      *) printf -v hex '%%%02X' "'$char"; escaped+=$hex ;;
    esac
  done
  printf '\033]7;file://localhost%s\007' "$escaped"
  if [[ $PS1 != *kavro-prompt* ]]; then
    if [[ -z $NO_COLOR && $PS1 != *'\e['* && $PS1 != *'\033['* && $PS1 != *$'\e['* ]]; then
      if [[ $EUID -eq 0 ]]; then
        PS1='\[\e[1;35m\]'"$PS1"'\[\e[0m\]'
      else
        PS1='\[\e[1;32m\]'"$PS1"'\[\e[0m\]'
      fi
    fi
    PS1+='\[\e]133;kavro-prompt\a\]'
  fi
  return "$kavro_status"
}
if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a '* ]]; then
  PROMPT_COMMAND+=(kavro_report_cwd)
else
  PROMPT_COMMAND="${PROMPT_COMMAND}"$'\n'kavro_report_cwd
fi
"#;

pub async fn open_ssh(
    id: &str,
    cols: u16,
    rows: u16,
    container: Option<String>,
    enhanced: bool,
    log_directory: Reply<Option<std::path::PathBuf>>,
    plain_logs: bool,
    events: Channel<TerminalEvent>,
    remote: Arc<Remote>,
    window: &str,
    state: &Workspace,
) -> Reply<()> {
    let container = container.as_deref().map(docker_id).transpose()?;
    let prepare_pty = async {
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
        Ok::<_, String>(channel)
    };
    let probe_shell = async { enhanced && container.is_none() && remote.uses_bash().await };
    let connect = async {
        let (channel, use_bash) = tokio::join!(prepare_pty, probe_shell);
        let mut channel = channel?;
        if let Some(container) = container {
            let command = format!("docker exec -it {container} sh -c 'command -v bash >/dev/null && exec bash; exec sh'");
            channel
                .exec(true, command)
                .await
                .map_err(|error| error.to_string())?;
        } else if use_bash {
            channel
                .exec(
                    true,
                    format!("exec bash --rcfile /dev/fd/3 -i 3<<'KAVRO_BASH_RC'\n{BASH_CWD_SETUP}{}\nKAVRO_BASH_RC\n", include_str!("shell-colors.sh")),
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

    let log_host: String = remote
        .hostname
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
                ch
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    let (tx, mut rx) = async_mpsc::channel(128);
    let (shutdown, mut closing) = tokio::sync::watch::channel(false);
    {
        let mut sessions = state.0.lock().unwrap();
        if !sessions.accepts_terminals(window) {
            return Err("窗口已关闭".into());
        }
        if sessions.entries.contains_key(id) {
            return Err("终端 ID 已存在".into());
        }
        sessions.entries.insert(
            id.into(),
            Session {
                window: window.into(),
                input: tx,
                remote,
                shutdown,
            },
        );
    }
    tauri::async_runtime::spawn(async move {
        let mut logger = match log_directory {
            Ok(Some(path)) => {
                let (send, receive) = async_mpsc::channel(64);
                let warnings = events.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = write_terminal_log(path, log_host, plain_logs, receive).await {
                        let _ = warnings.send(TerminalEvent::Warning {
                            message: format!("终端日志写入失败 · {error}"),
                        });
                    }
                });
                Some(send)
            }
            Ok(None) => None,
            Err(message) => {
                let _ = events.send(TerminalEvent::Warning { message });
                None
            }
        };
        let mut normal = false;
        let mut receive = |message| match message {
            Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                if events
                    .send(TerminalEvent::Output { bytes: data.to_vec() })
                    .is_err()
                {
                    return false;
                }
                if let Some(sender) = &logger {
                    if let Err(error) = sender.try_send(data.to_vec()) {
                        if matches!(error, async_mpsc::error::TrySendError::Full(_)) {
                            let _ = events.send(TerminalEvent::Warning {
                                message: "日志写入速度不足，本次会话已停止记录".into(),
                            });
                        }
                        logger = None;
                    }
                }
                true
            }
            Some(ChannelMsg::ExitStatus { .. }) => {
                normal = true;
                true
            }
            None | Some(ChannelMsg::Close) => false,
            _ => true,
        };
        let graceful = tokio::select! {
            biased;
            request = closing.changed() => request.is_ok(),
            _ = async {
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
                        message = channel.wait() => if !receive(message) { break; }
                    }
                }
            } => false,
        };
        if graceful {
            let _ = tokio::time::timeout(EXIT_GRACE - EXIT_INTERRUPT_DELAY, async {
                // Cancel the current line before typing exit so its text cannot be appended to a draft command.
                if channel.data_bytes(&b"\x03"[..]).await.is_err() {
                    return;
                }
                tokio::time::sleep(EXIT_INTERRUPT_DELAY).await;
                if channel.data_bytes(&b"exit\r"[..]).await.is_err() {
                    return;
                }
                while receive(channel.wait().await) {}
            })
            .await;
        }
        drop(logger);
        let _ = tokio::time::timeout(EXIT_INTERRUPT_DELAY, channel.close()).await;
        let _ = events.send(TerminalEvent::Exit { normal });
    });
    Ok(())
}

async fn write_terminal_log(
    path: std::path::PathBuf,
    host: String,
    plain_logs: bool,
    mut receive: async_mpsc::Receiver<Vec<u8>>,
) -> std::io::Result<()> {
    let mut directory = tokio::fs::DirBuilder::new();
    directory.recursive(true);
    #[cfg(unix)]
    directory.mode(0o700);
    directory.create(&path).await?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let suffix = uuid::Uuid::new_v4().to_string();
    let filename = format!("{stamp}_{host}_{}.log", &suffix[..8]);
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let file = options.open(path.join(filename)).await?;
    let mut file = tokio::io::BufWriter::new(file);
    let mut plain = PlainLog::default();
    let mut chunks = Vec::with_capacity(16);
    while receive.recv_many(&mut chunks, 16).await != 0 {
        for bytes in chunks.drain(..) {
            if plain_logs {
                file.write_all(&plain.strip(&bytes)).await?;
            } else {
                file.write_all(&bytes).await?;
            }
        }
        file.flush().await?;
    }
    Ok(())
}

#[derive(Default)]
enum PlainLog {
    #[default]
    Text,
    Escape,
    Csi,
    String,
    StringEscape,
    Intermediate,
}

impl PlainLog {
    fn strip(&mut self, data: &[u8]) -> Vec<u8> {
        let mut text = Vec::with_capacity(data.len());
        for &byte in data {
            *self = match self {
                Self::Text if byte == 27 => Self::Escape,
                Self::Text => {
                    if byte >= 32 && byte != 127 || matches!(byte, b'\r' | b'\n' | b'\t') {
                        text.push(byte);
                    }
                    Self::Text
                }
                Self::Escape => match byte {
                    b'[' => Self::Csi,
                    b']' | b'P' | b'X' | b'^' | b'_' => Self::String,
                    0x20..=0x2f => Self::Intermediate,
                    _ => Self::Text,
                },
                Self::Csi if (0x40..=0x7e).contains(&byte) => Self::Text,
                Self::Csi => Self::Csi,
                Self::String if byte == 7 => Self::Text,
                Self::String if byte == 27 => Self::StringEscape,
                Self::String => Self::String,
                Self::StringEscape if byte == b'\\' => Self::Text,
                Self::StringEscape => Self::String,
                Self::Intermediate if (0x30..=0x7e).contains(&byte) => Self::Text,
                Self::Intermediate => Self::Intermediate,
            };
        }
        text
    }
}

#[cfg(test)]
mod tests {
    use super::PlainLog;

    #[test]
    fn text_logging_preserves_utf8_and_strips_split_control_sequences() {
        let mut log = PlainLog::default();
        assert_eq!(log.strip(b"ok\x1b[3"), b"ok");
        assert_eq!(
            log.strip("1m红色\x1b]7;file:///tmp".as_bytes()),
            "红色".as_bytes()
        );
        assert_eq!(log.strip(b"\x1b"), b"");
        assert_eq!(log.strip(b"\\done\r\n"), b"done\r\n");
    }
}
