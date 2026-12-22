use crate::{Reply, TerminalEvent, Workspace, EXIT_INTERRUPT_DELAY};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use uuid::Uuid;

type Writer = Arc<Mutex<Box<dyn Write + Send>>>;
type Killer = Arc<Mutex<Option<Box<dyn ChildKiller + Send + Sync>>>>;

struct LocalTerminal {
    master: Box<dyn MasterPty + Send>,
    writer: Writer,
    killer: Killer,
    exited: tokio::sync::watch::Receiver<()>,
    closing: bool,
}

impl Drop for LocalTerminal {
    fn drop(&mut self) {
        if let Some(mut killer) = self.killer.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = killer.kill();
        }
    }
}

#[derive(Default)]
pub struct LocalTerminals(Mutex<HashMap<(String, Uuid), LocalTerminal>>);

impl LocalTerminals {
    pub fn request_exit(&self, label: Option<&str>, waiting: &mut tokio::task::JoinSet<()>) {
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for ((owner, _), terminal) in entries.iter_mut() {
            if label.is_some_and(|label| owner != label) {
                continue;
            }
            let mut exited = terminal.exited.clone();
            if !terminal.closing && exited.has_changed().is_ok() {
                terminal.closing = true;
                let writer = Arc::clone(&terminal.writer);
                tauri::async_runtime::spawn_blocking(move || {
                    let mut writer = writer.lock().unwrap_or_else(|e| e.into_inner());
                    if writer
                        .write_all(b"\x03")
                        .and_then(|_| writer.flush())
                        .is_ok()
                    {
                        std::thread::sleep(EXIT_INTERRUPT_DELAY);
                        let _ = writer.write_all(b"exit\r").and_then(|_| writer.flush());
                    }
                });
            }
            waiting.spawn(async move {
                let _ = exited.changed().await;
            });
        }
    }

    pub fn close(&self, label: Option<&str>) {
        self.0
            .lock()
            .unwrap()
            .retain(|(owner, _), _| label.is_some_and(|label| owner != label));
    }
}

fn key(window: &WebviewWindow, id: &str) -> Reply<(String, Uuid)> {
    let id = Uuid::parse_str(id).map_err(|_| "无效的本地终端 ID")?;
    Ok((window.label().to_owned(), id))
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(2),
        rows: rows.max(2),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn shell(home: Option<PathBuf>) -> CommandBuilder {
    #[cfg(target_os = "windows")]
    let mut command = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|root| root.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .filter(|path| path.is_file())
        .map(|path| {
            let mut command = CommandBuilder::new(path);
            command.args(["-NoLogo", "-NoExit", "-Command", r#"
$global:__kavroPrompt = (Get-Command prompt -CommandType Function).ScriptBlock
function global:prompt {
    $promptText = & $global:__kavroPrompt
    if ($ExecutionContext.SessionState.Path.CurrentLocation.Provider.Name -eq 'FileSystem') {
        try {
            $uri = [Uri]::new($ExecutionContext.SessionState.Path.CurrentLocation.ProviderPath)
            [Console]::Write("$([char]27)]7;$($uri.AbsoluteUri)$([char]7)")
        } catch {}
    }
    $promptText
}
"#]);
            command
        })
        .unwrap_or_else(CommandBuilder::new_default_prog);
    #[cfg(not(target_os = "windows"))]
    let mut command = CommandBuilder::new_default_prog();
    if let Some(home) = home {
        command.cwd(home);
    }
    command.env("TERM", "xterm-256color");
    command
}

#[tauri::command]
pub async fn open_local_terminal(
    id: String,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    window: WebviewWindow,
    workspace: State<'_, Workspace>,
    terminals: State<'_, LocalTerminals>,
) -> Reply<()> {
    let key = key(&window, &id)?;
    let home = window.app_handle().path().home_dir().ok();
    let (exited, completion) = tokio::sync::watch::channel(());
    let (terminal, mut reader, mut child) =
        tauri::async_runtime::spawn_blocking(move || -> Reply<_> {
            let pair = native_pty_system()
                .openpty(size(cols, rows))
                .map_err(|error| error.to_string())?;
            let reader = pair
                .master
                .try_clone_reader()
                .map_err(|error| error.to_string())?;
            let writer = pair
                .master
                .take_writer()
                .map_err(|error| error.to_string())?;
            let child = pair
                .slave
                .spawn_command(shell(home))
                .map_err(|error| error.to_string())?;
            let terminal = LocalTerminal {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: Arc::new(Mutex::new(Some(child.clone_killer()))),
                exited: completion,
                closing: false,
            };
            Ok((terminal, reader, child))
        })
        .await
        .map_err(|error| error.to_string())??;
    let killer = Arc::clone(&terminal.killer);
    {
        // Register while the window lock is held so shutdown can take a complete snapshot.
        let windows = workspace.0.lock().unwrap_or_else(|e| e.into_inner());
        if !windows.accepts_terminals(window.label()) {
            return Err("窗口已关闭".into());
        }
        let mut entries = terminals.0.lock().unwrap_or_else(|e| e.into_inner());
        if entries.contains_key(&key) {
            return Err("本地终端已打开".into());
        }
        entries.insert(key, terminal);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut buffer = [0; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    if events
                        .send(TerminalEvent::Output {
                            bytes: buffer[..count].to_vec(),
                            tracked: false,
                        })
                        .is_err()
                    {
                        let _ = child.kill();
                        break;
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        let normal = child.wait().is_ok_and(|status| status.success());
        killer.lock().unwrap_or_else(|e| e.into_inner()).take();
        let _ = events.send(TerminalEvent::Exit { normal });
        drop(exited);
    });
    Ok(())
}

#[tauri::command]
pub async fn local_terminal_input(
    request: tauri::ipc::Request<'_>,
    window: WebviewWindow,
    terminals: State<'_, LocalTerminals>,
) -> Reply<()> {
    let (id, bytes) = crate::terminal::read_input_request(&request)?;
    let key = key(&window, id)?;
    let writer = terminals
        .0
        .lock()
        .unwrap()
        .get(&key)
        .filter(|terminal| !terminal.closing)
        .map(|terminal| Arc::clone(&terminal.writer))
        .ok_or("本地终端已关闭")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = writer.lock().unwrap_or_else(|e| e.into_inner());
        writer
            .write_all(&bytes)
            .and_then(|_| writer.flush())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn local_terminal_resize(
    id: String,
    cols: u16,
    rows: u16,
    window: WebviewWindow,
    terminals: State<'_, LocalTerminals>,
) -> Reply<()> {
    let key = key(&window, &id)?;
    let entries = terminals.0.lock().unwrap_or_else(|e| e.into_inner());
    entries
        .get(&key)
        .ok_or("本地终端已关闭")?
        .master
        .resize(size(cols, rows))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn close_local_terminal(
    id: String,
    window: WebviewWindow,
    terminals: State<'_, LocalTerminals>,
) -> Reply<()> {
    let key = key(&window, &id)?;
    let terminal = terminals.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
    drop(terminal);
    Ok(())
}
