use crate::lock::MutexExt;
use russh::ChannelMsg;
use serde::Deserialize;
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    io::AsyncWriteExt,
    sync::{mpsc as async_mpsc, Notify},
    time::Instant,
};

use crate::{
    ssh::{docker_id, Remote, StartupStage},
    Reply, Session, TerminalEvent, Workspace, EXIT_GRACE, EXIT_INTERRUPT_DELAY,
};

const OUTPUT_BATCH_INTERVAL: Duration = Duration::from_millis(8);
const OUTPUT_BATCH_BYTES: usize = 64 * 1024;
const OUTPUT_HIGH_WATERMARK: usize = 128 * 1024;
const OUTPUT_LOW_WATERMARK: usize = 32 * 1024;
const MAX_BUFFERED_OUTPUT: usize = 512 * 1024;
const OUTPUT_STALL_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Default)]
pub struct OutputFlow {
    pending: AtomicUsize,
    changed: Notify,
}

impl OutputFlow {
    pub fn acknowledge(&self, bytes: usize) {
        let mut pending = self.pending.load(Ordering::Relaxed);
        while let Err(actual) = self.pending.compare_exchange_weak(
            pending,
            pending.saturating_sub(bytes),
            Ordering::Relaxed,
            Ordering::Relaxed,
        ) {
            pending = actual;
        }
        self.changed.notify_one();
    }

    fn can_read(&self, was_blocked: bool) -> bool {
        let pending = self.pending.load(Ordering::Relaxed);
        if was_blocked {
            pending <= OUTPUT_LOW_WATERMARK
        } else {
            pending < OUTPUT_HIGH_WATERMARK
        }
    }

    fn send(&self, events: &Channel<TerminalEvent>, bytes: Vec<u8>) -> bool {
        self.pending.fetch_add(bytes.len(), Ordering::Relaxed);
        events
            .send(TerminalEvent::Output {
                bytes,
                tracked: true,
            })
            .is_ok()
    }
}

pub enum Input {
    Write(Vec<u8>),
    Resize(u16, u16),
}

pub fn read_input_request<'a>(request: &'a tauri::ipc::Request<'_>) -> Reply<(&'a str, Vec<u8>)> {
    let id = request
        .headers()
        .get("x-kavro-terminal-id")
        .and_then(|id| id.to_str().ok())
        .ok_or("缺少终端 ID")?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        // Some WebViews fall back to the postMessage transport.
        tauri::ipc::InvokeBody::Json(data) => {
            Vec::<u8>::deserialize(data).map_err(|_| "终端输入不是字节流")?
        }
    };
    Ok((id, bytes))
}

pub async fn send(id: &str, window: &str, input: Input, state: &Workspace) -> Reply<()> {
    let sender = state
        .0
        .lock()
        .unwrap()
        .entries
        .get(id)
        .filter(|session| session.window == window && !*session.shutdown.borrow())
        .map(|session| session.input.clone())
        .ok_or("终端已关闭")?;
    sender
        .send(input)
        .await
        .map_err(|_| "终端已关闭".to_owned())
}

async fn wait_for_ssh_reply(
    channel: &mut russh::Channel<russh::client::Msg>,
    buffered: &mut Vec<u8>,
    rejection: &str,
) -> Reply<()> {
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Success => return Ok(()),
            ChannelMsg::Failure | ChannelMsg::Close | ChannelMsg::Eof => break,
            ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                if buffered.len() + data.len() > MAX_BUFFERED_OUTPUT {
                    return Err("SSH 启动输出过多".into());
                }
                buffered.extend_from_slice(&data);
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
  if [[ ${kavro_compact_prompt:-} == 1 ]]; then PS1='\u:\w\$ '; fi
  if [[ $PS1 != *kavro-prompt* ]]; then
    if [[ -z ${NO_COLOR:-} && $PS1 != *'\e['* && $PS1 != *'\033['* && $PS1 != *$'\e['* ]]; then
      PS1='\[\e[36m\]'"$PS1"'\[\e[0m\]'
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

#[derive(Clone)]
pub struct OpenOptions<'a> {
    pub id: &'a str,
    pub size: (u16, u16),
    pub container: Option<String>,
    pub enhanced: bool,
    pub follow_file_colors: bool,
    pub compact_prompt: bool,
    pub log_directory: Reply<Option<std::path::PathBuf>>,
    pub plain_logs: bool,
    pub window: &'a str,
}

pub async fn open_ssh(
    options: OpenOptions<'_>,
    events: Channel<TerminalEvent>,
    remote: Arc<Remote>,
    reused: Option<(&str, u64)>,
    state: &Workspace,
) -> Reply<()> {
    let OpenOptions {
        id,
        size: (cols, rows),
        container,
        enhanced,
        follow_file_colors,
        compact_prompt,
        log_directory,
        plain_logs,
        window,
    } = options;
    let deadline = Instant::now()
        + if reused.is_some() {
            Duration::from_secs(4)
        } else {
            Duration::from_secs(15)
        };
    let _ = events.send(TerminalEvent::Startup(StartupStage::OpeningPty));
    let container = container.as_deref().map(docker_id).transpose()?;
    let mut opening = remote.open_terminal_channel(deadline).await?;
    let channel = opening.channel_mut();
    let mut buffered = Vec::with_capacity(OUTPUT_BATCH_BYTES);
    let connect = async {
        let prepare_pty = async {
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
            wait_for_ssh_reply(channel, &mut buffered, "目标主机拒绝分配 SSH 终端").await?;
            let _ = events.send(TerminalEvent::Startup(StartupStage::PtyReady));
            Ok::<(), String>(())
        };
        let probe_shell = async { Ok(enhanced && container.is_none() && remote.uses_bash().await) };
        let ((), use_bash) = tokio::try_join!(prepare_pty, probe_shell)?;
        state
            .0
            .lock_recover()
            .validate_terminal_start(window, reused)?;
        let _ = events.send(TerminalEvent::Startup(StartupStage::StartingShell));
        if let Some(container) = container {
            let command = format!("docker exec -it {container} sh -c 'command -v bash >/dev/null && exec bash; exec sh'");
            channel
                .exec(true, command)
                .await
                .map_err(|error| error.to_string())?;
        } else if use_bash {
            let compact_prompt = if compact_prompt {
                "kavro_compact_prompt=1\n"
            } else {
                ""
            };
            let file_colors = if follow_file_colors {
                "kavro_follow_file_colors=1\n"
            } else {
                ""
            };
            channel
                .exec(
                    true,
                    format!("exec bash --rcfile /dev/fd/3 -i 3<<'KAVRO_BASH_RC'\n{BASH_CWD_SETUP}{compact_prompt}{file_colors}{}\nKAVRO_BASH_RC\n", include_str!("shell-colors.sh")),
                )
                .await
                .map_err(|error| error.to_string())?;
        } else {
            channel
                .request_shell(true)
                .await
                .map_err(|error| error.to_string())?;
        }
        wait_for_ssh_reply(channel, &mut buffered, "目标主机拒绝启动 SSH Shell").await
    };
    tokio::time::timeout_at(deadline, connect)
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
    let output_flow = Arc::new(OutputFlow::default());
    {
        let mut sessions = state.0.lock_recover();
        sessions.validate_terminal_start(window, reused)?;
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
                output_flow: output_flow.clone(),
            },
        );
    }
    let channel = opening.into_channel();
    tauri::async_runtime::spawn(async move {
        let mut logger = match log_directory {
            Ok(Some(path)) => {
                let (send, receive) = async_mpsc::channel(64);
                let warnings = events.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) =
                        write_terminal_log(path, log_host, plain_logs, receive).await
                    {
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
        let (mut reader, writer) = channel.split();
        let mut normal = false;
        let mut output = buffered;
        let mut last_flush = Instant::now() - OUTPUT_BATCH_INTERVAL;
        let mut blocked_since = None;
        let mut slow_renderer = false;
        let mut collect = |message, output: &mut Vec<u8>| match message {
            Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                output.extend_from_slice(&data);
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
        let graceful = loop {
            if output_flow.can_read(blocked_since.is_some()) {
                blocked_since = None;
            } else if blocked_since.is_none() {
                blocked_since = Some(Instant::now());
            }
            let deadline = last_flush + OUTPUT_BATCH_INTERVAL;
            if !output.is_empty()
                && blocked_since.is_none()
                && (output.len() >= OUTPUT_BATCH_BYTES || Instant::now() >= deadline)
            {
                let mut remaining = Vec::new();
                if output.len() > OUTPUT_BATCH_BYTES {
                    remaining = output.split_off(OUTPUT_BATCH_BYTES);
                }
                if !output_flow.send(&events, std::mem::replace(&mut output, remaining)) {
                    break false;
                }
                last_flush = Instant::now();
                continue;
            }
            tokio::select! {
                biased;
                request = closing.changed() => break request.is_ok(),
                item = rx.recv() => match item {
                    Some(Input::Write(data)) => {
                        if writer.data_bytes(data).await.is_err() { break false; }
                    }
                    Some(Input::Resize(cols, rows)) => {
                        if writer.window_change(cols.max(1).into(), rows.max(1).into(), 0, 0).await.is_err() { break false; }
                    }
                    None => break false,
                },
                _ = output_flow.changed.notified(), if blocked_since.is_some() => {},
                _ = tokio::time::sleep_until(blocked_since.unwrap_or_else(Instant::now) + OUTPUT_STALL_TIMEOUT),
                    if blocked_since.is_some() =>
                {
                    slow_renderer = true;
                    break false;
                }
                _ = tokio::time::sleep_until(deadline), if !output.is_empty() && blocked_since.is_none() => {},
                message = reader.wait(), if blocked_since.is_none() => {
                    if !collect(message, &mut output) { break false; }
                }
            }
        };
        if graceful {
            let _ = tokio::time::timeout(EXIT_GRACE - EXIT_INTERRUPT_DELAY, async {
                // Cancel the current line before typing exit so its text cannot be appended to a draft command.
                if writer.data_bytes(&b"\x03"[..]).await.is_err() {
                    return;
                }
                tokio::time::sleep(EXIT_INTERRUPT_DELAY).await;
                if writer.data_bytes(&b"exit\r"[..]).await.is_err() {
                    return;
                }
                while collect(reader.wait().await, &mut output) {
                    if !output.is_empty()
                        && output_flow.can_read(false)
                        && !output_flow.send(&events, std::mem::take(&mut output))
                    {
                        break;
                    }
                    if output.len() >= MAX_BUFFERED_OUTPUT {
                        break;
                    }
                }
            })
            .await;
        }
        if !output.is_empty() {
            let _ = output_flow.send(&events, output);
        }
        if slow_renderer {
            let _ = events.send(TerminalEvent::Warning {
                message: "终端输出处理超时，会话已断开".into(),
            });
        }
        drop(logger);
        let _ = tokio::time::timeout(EXIT_INTERRUPT_DELAY, writer.close()).await;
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
    use super::{OutputFlow, PlainLog, OUTPUT_HIGH_WATERMARK, OUTPUT_LOW_WATERMARK};
    use std::sync::atomic::Ordering;

    #[test]
    fn output_stays_paused_until_the_low_watermark() {
        let flow = OutputFlow::default();
        flow.pending.store(OUTPUT_HIGH_WATERMARK, Ordering::Relaxed);
        assert!(!flow.can_read(false));
        flow.acknowledge(1);
        assert!(!flow.can_read(true));
        flow.acknowledge(OUTPUT_HIGH_WATERMARK - OUTPUT_LOW_WATERMARK - 1);
        assert!(flow.can_read(true));
    }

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
