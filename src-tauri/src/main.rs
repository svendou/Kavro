#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod credentials;
mod database;
mod db_cancel;
mod docker;
mod files;
mod files_delete;
mod files_scan;
mod github;
mod latency;
mod lock;
mod remote_db;
use lock::MutexExt;
mod local_terminal;
mod logs;
mod settings;
mod ssh;
mod ssh_config;
mod ssh_jump;
mod storage;
mod terminal;
#[cfg(target_os = "windows")]
mod window_chrome;

use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    ipc::Channel, AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use tokio_util::sync::CancellationToken;

type Reply<T> = Result<T, String>;
const EXIT_GRACE: Duration = Duration::from_secs(1);
const EXIT_INTERRUPT_DELAY: Duration = Duration::from_millis(80);
struct Session {
    window: String,
    input: tokio::sync::mpsc::Sender<terminal::Input>,
    remote: Arc<ssh::Remote>,
    shutdown: tokio::sync::watch::Sender<bool>,
    output_flow: Arc<terminal::OutputFlow>,
}

#[derive(Default)]
struct SessionRegistry {
    windows: HashSet<String>,
    closing: HashSet<String>,
    quitting: bool,
    exit_ready: bool,
    entries: HashMap<String, Session>,
    credential_generations: HashMap<String, u64>,
}

impl SessionRegistry {
    fn accepts_terminals(&self, label: &str) -> bool {
        !self.quitting && self.windows.contains(label) && !self.closing.contains(label)
    }

    fn validate_terminal_start(&self, window: &str, reused: Option<(&str, u64)>) -> Reply<()> {
        if !self.accepts_terminals(window) {
            return Err("窗口已关闭".into());
        }
        if reused
            .is_some_and(|(profile, generation)| self.credential_generation(profile) != generation)
        {
            return Err("SSH 凭据已更改，请重新连接".into());
        }
        Ok(())
    }

    fn credential_generation(&self, profile: &str) -> u64 {
        self.credential_generations
            .get(profile)
            .copied()
            .unwrap_or(0)
    }

    fn invalidate_credentials(&mut self, profile: String) -> u64 {
        let generation = self.credential_generations.entry(profile).or_default();
        *generation += 1;
        *generation
    }

    fn reusable_remote(
        &self,
        window: &str,
        identity: &ssh::ConnectionIdentity,
        generation: u64,
    ) -> Option<Arc<ssh::Remote>> {
        self.entries
            .values()
            .find(|session| {
                session.window == window
                    && !session.input.is_closed()
                    && !*session.shutdown.borrow()
                    && session.remote.can_reuse(identity, generation)
            })
            .map(|session| session.remote.clone())
    }
}

#[derive(Default)]
struct Workspace(Mutex<SessionRegistry>);

#[derive(Default)]
struct Transfers(
    Mutex<HashMap<String, ActiveTransfer>>,
    Mutex<HashMap<String, files::Flow>>,
);

impl Transfers {
    fn flow(&self, label: &str) -> files::Flow {
        self.1
            .lock_recover()
            .entry(label.to_string())
            .or_default()
            .clone()
    }
}

#[tauri::command]
fn configure_flow(
    paused: bool,
    limit: u64,
    window: WebviewWindow,
    transfers: State<'_, Transfers>,
) {
    transfers.flow(window.label()).configure(paused, limit);
}

#[derive(Default)]
struct DirectoryReads(Mutex<HashMap<(String, bool), Arc<tokio::sync::Notify>>>);

struct ActiveTransfer {
    window: String,
    cancel: CancellationToken,
}

struct DroppedFile {
    window: String,
    name: String,
    file: std::fs::File,
    folder: tempfile::TempDir,
}

#[derive(Default)]
struct DroppedFiles(Mutex<HashMap<String, DroppedFile>>);

#[tauri::command]
fn start_dropped_file(
    name: String,
    window: WebviewWindow,
    files: State<'_, DroppedFiles>,
) -> Reply<String> {
    if !files::valid_name(&name) {
        return Err("无效的文件名".into());
    }
    let folder = tempfile::tempdir().map_err(|error| error.to_string())?;
    let file =
        std::fs::File::create(folder.path().join(&name)).map_err(|error| error.to_string())?;
    let token = uuid::Uuid::new_v4().to_string();
    files.0.lock_recover().insert(
        token.clone(),
        DroppedFile {
            window: window.label().into(),
            name,
            folder,
            file,
        },
    );
    Ok(token)
}

#[tauri::command]
fn append_dropped_file(
    token: String,
    chunk: Vec<u8>,
    window: WebviewWindow,
    files: State<'_, DroppedFiles>,
) -> Reply<()> {
    use std::io::Write;
    if chunk.len() > 256 * 1024 {
        return Err("文件分块超过限制".into());
    }
    let mut stages = files.0.lock_recover();
    let stage = stages
        .get_mut(&token)
        .filter(|stage| stage.window == window.label())
        .ok_or("上传已取消")?;
    stage
        .file
        .write_all(&chunk)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn discard_dropped_file(token: String, window: WebviewWindow, files: State<'_, DroppedFiles>) {
    let mut stages = files.0.lock_recover();
    if stages
        .get(&token)
        .is_some_and(|stage| stage.window == window.label())
    {
        stages.remove(&token);
    }
}

#[tauri::command]
fn cancel_transfer(token: String, window: WebviewWindow, transfers: State<'_, Transfers>) {
    let active = transfers.0.lock_recover();
    if let Some(transfer) = active
        .get(&token)
        .filter(|transfer| transfer.window == window.label())
    {
        transfer.cancel.cancel();
    }
}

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

enum TerminalEvent {
    Output { bytes: Vec<u8>, tracked: bool },
    Exit { normal: bool },
    Warning { message: String },
    Startup(ssh::StartupStage),
}

// One ordered IPC channel carries output, warnings and exit. The first byte is the frame type.
impl tauri::ipc::IpcResponse for TerminalEvent {
    fn body(self) -> tauri::Result<tauri::ipc::InvokeResponseBody> {
        let packet = match self {
            Self::Output { bytes, tracked } => {
                let mut packet = Vec::with_capacity(bytes.len() + 1);
                packet.push(u8::from(tracked));
                packet.extend(bytes);
                packet
            }
            Self::Exit { normal } => vec![2, u8::from(normal)],
            Self::Startup(stage) => vec![4, stage as u8],
            Self::Warning { message } => {
                let mut packet = vec![3];
                packet.extend(message.into_bytes());
                packet
            }
        };
        Ok(tauri::ipc::InvokeResponseBody::Raw(packet))
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
struct WindowPosition {
    x: i32,
    y: i32,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
struct WindowBounds {
    width: u32,
    height: u32,
    position: Option<WindowPosition>,
}

#[tauri::command]
fn reveal_workspace(window: WebviewWindow) -> Reply<()> {
    #[cfg(target_os = "windows")]
    if !window.is_visible().map_err(|e| e.to_string())? {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
    }
    let _ = window;
    Ok(())
}

#[cfg(target_os = "windows")]
fn startup_fallback(window: WebviewWindow) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
        if matches!(window.is_visible(), Ok(false)) {
            let _ = window.show();
        }
    });
}

#[tauri::command]
async fn database_inspect(
    request: database::DatabaseOpen,
    request_id: Option<String>,
) -> Reply<database::DatabaseInfo> {
    let (_guard, cancelled) = db_cancel::register_flag(request_id)?;
    tokio::task::spawn_blocking(move || database::inspect_with_cancel(request, cancelled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn database_query(
    request: database::DatabaseOpen,
    sql: String,
    limit: usize,
    offset: usize,
    request_id: Option<String>,
) -> Reply<database::QueryResult> {
    let (_guard, cancelled) = db_cancel::register_flag(request_id)?;
    tokio::task::spawn_blocking(move || {
        database::query_with_cancel(request, sql, limit, offset, cancelled)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn window_bounds(window: WebviewWindow) -> Reply<Option<WindowBounds>> {
    if window.is_fullscreen().map_err(|error| error.to_string())?
        || window.is_maximized().map_err(|error| error.to_string())?
        || window.is_minimized().map_err(|error| error.to_string())?
    {
        return Ok(None);
    }
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let size = window
        .inner_size()
        .map_err(|error| error.to_string())?
        .to_logical::<u32>(scale);
    Ok(Some(WindowBounds {
        width: size.width,
        height: size.height,
        position: window.outer_position().ok().map(|position| WindowPosition {
            x: position.x,
            y: position.y,
        }),
    }))
}

fn overlap(bounds: WindowBounds, origin: (i32, i32), size: (u32, u32), scale: f64) -> i64 {
    let Some(p) = bounds.position else { return 0 };
    let length = |a: i32, width: u32, b: i32, span: u32| {
        let start = i64::from(a);
        let edge = i64::from(b);
        ((start + (width.min(16384) as f64 * scale).round() as i64).min(edge + i64::from(span))
            - start.max(edge))
        .max(0)
    };
    length(p.x, bounds.width, origin.0, size.0) * length(p.y, bounds.height, origin.1, size.1)
}

#[test]
fn window_overlapping_scaled_secondary_screen() {
    let saved = WindowBounds {
        width: 1000,
        height: 600,
        position: Some(WindowPosition { x: -10, y: 20 }),
    };
    assert!(
        overlap(saved, (0, 0), (1920, 1080), 1.5) > overlap(saved, (-1600, 0), (1600, 900), 1.0)
    );
    assert_eq!(overlap(saved, (2000, 0), (1920, 1080), 1.0), 0);
}

#[cfg(target_os = "windows")]
fn frame_path(window: &WebviewWindow) -> Option<std::path::PathBuf> {
    let dir = window.app_handle().path().app_local_data_dir().ok()?;
    Some(dir.join(if window.label() == "main" {
        "main-frame.json"
    } else {
        "ssh-frame.json"
    }))
}

#[tauri::command]
fn forget_frame(window: WebviewWindow) -> Reply<()> {
    #[cfg(target_os = "windows")]
    {
        let frame = window_bounds(window.clone())?;
        window
            .state::<settings::Config>()
            .reset_frame(window.label(), frame);
    }
    #[cfg(target_os = "windows")]
    if let Some(path) = frame_path(&window) {
        match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    let _ = window;
    Ok(())
}

#[tauri::command]
async fn apply_window_preset(
    window: WebviewWindow,
    preset: String,
    bounds: Option<WindowBounds>,
    restore_local: Option<bool>,
) -> Reply<()> {
    #[cfg(not(target_os = "windows"))]
    let _ = restore_local;
    #[cfg(target_os = "windows")]
    let bounds = bounds.or_else(|| {
        if restore_local != Some(true) {
            return None;
        }
        serde_json::from_slice(&std::fs::read(frame_path(&window)?).ok()?).ok()
    });
    let minimum = tauri::LogicalSize::<f64>::new(820.0, 570.0);
    let requested = if let Some(bounds) = bounds {
        Some(tauri::LogicalSize::new(
            f64::from(bounds.width.clamp(1, 16384)),
            f64::from(bounds.height.clamp(1, 16384)),
        ))
    } else if preset == "fit" || preset.is_empty() {
        None
    } else {
        let (width, height) = preset.split_once('x').ok_or("无效的窗口尺寸")?;
        let width = width.parse::<u32>().map_err(|_| "无效的窗口宽度")?;
        let height = height.parse::<u32>().map_err(|_| "无效的窗口高度")?;
        if !(820..=7680).contains(&width) || !(570..=4320).contains(&height) {
            return Err("窗口尺寸超出范围".into());
        }
        Some(tauri::LogicalSize::new(f64::from(width), f64::from(height)))
    };
    if window.is_fullscreen().map_err(|error| error.to_string())? {
        return Err("已保存窗口尺寸，退出全屏后可在下次打开窗口时应用".into());
    }
    if window.is_maximized().map_err(|error| error.to_string())? {
        window.unmaximize().map_err(|error| error.to_string())?;
    }
    let position = bounds.and_then(|bounds| bounds.position);
    let saved_monitor = bounds.and_then(|saved| {
        let monitors = window.available_monitors().ok()?;
        monitors
            .into_iter()
            .filter_map(|monitor| {
                let area = overlap(
                    saved,
                    (monitor.position().x, monitor.position().y),
                    (monitor.size().width, monitor.size().height),
                    monitor.scale_factor(),
                );
                (area > 0).then_some((area, monitor))
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, monitor)| monitor)
    });
    let restore_position = saved_monitor.is_some();
    let monitor = saved_monitor
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let decorations = window.outer_size().ok().zip(window.inner_size().ok());
        let (frame_width, frame_height) = decorations.map_or((0, 0), |(outer, inner)| {
            (
                outer.width.saturating_sub(inner.width),
                outer.height.saturating_sub(inner.height),
            )
        });
        let work = monitor.work_area();
        let available = tauri::PhysicalSize::new(
            work.size.width.saturating_sub(frame_width).max(1),
            work.size.height.saturating_sub(frame_height).max(1),
        );
        let scale = monitor.scale_factor();
        let logical_area = available.to_logical::<f64>(scale);
        let min = tauri::LogicalSize::new(
            minimum.width.min(logical_area.width),
            minimum.height.min(logical_area.height),
        );
        let min_physical = min.to_physical::<u32>(scale);
        let size = requested.map_or(available, |size| {
            let size = size.to_physical::<u32>(scale);
            tauri::PhysicalSize::new(
                size.width
                    .clamp(min_physical.width.min(available.width), available.width),
                size.height
                    .clamp(min_physical.height.min(available.height), available.height),
            )
        });
        if let Some(position) = position.filter(|_| restore_position) {
            // Keep a draggable strip on screen even if the user moved a full-sized window.
            let grip = (160.0 * scale) as i32;
            let x = position.x.clamp(
                work.position
                    .x
                    .saturating_sub((size.width as i32 - grip).max(0)),
                work.position
                    .x
                    .saturating_add((available.width as i32 - grip).max(0)),
            );
            let y = position.y.clamp(
                work.position.y,
                work.position
                    .y
                    .saturating_add((available.height as i32 - (60.0 * scale) as i32).max(0)),
            );
            // Some Wayland compositors choose the window position themselves.
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
        }
        window
            .set_min_size(Some(min))
            .map_err(|error| error.to_string())?;
        window.set_size(size).map_err(|error| error.to_string())?;
    } else {
        let size = requested.unwrap_or_else(|| {
            if window.label() == "main" {
                tauri::LogicalSize::new(1440.0, 860.0)
            } else {
                tauri::LogicalSize::new(1280.0, 800.0)
            }
        });
        window
            .set_min_size(Some(minimum))
            .map_err(|error| error.to_string())?;
        window.set_size(size).map_err(|error| error.to_string())?;
    }
    if !restore_position {
        let _ = window.center();
    }
    #[cfg(target_os = "windows")]
    if let Ok(Some(frame)) = window_bounds(window.clone()) {
        window
            .state::<settings::Config>()
            .initial_frame(window.label(), frame);
    }
    Ok(())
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
    {
        let mut sessions = state.0.lock_recover();
        if sessions.quitting {
            return Err("Kavro 正在退出".into());
        }
        sessions.windows.insert(label.clone());
    }
    let builder = WebviewWindowBuilder::new(&app, &label, url)
        .title("Kavro")
        .initialization_script(format!("window.kavroInitialHost = '{profile}';"))
        .inner_size(1280.0, 800.0)
        .min_inner_size(820.0, 570.0)
        .browser_accelerator_keys(false)
        .general_autofill_enabled(false)
        .center()
        .decorations(!cfg!(target_os = "windows"));
    #[cfg(target_os = "windows")]
    let builder = builder
        .visible(false)
        .shadow(true)
        .transparent(true)
        .effects(
            tauri::window::EffectsBuilder::new()
                .effect(tauri::window::Effect::Acrylic)
                .effect(tauri::window::Effect::Mica)
                .build(),
        );
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .traffic_light_position(tauri::LogicalPosition::new(14.0, 14.0))
        .hidden_title(true)
        .transparent(true)
        .effects(
            tauri::window::EffectsBuilder::new()
                .effect(tauri::window::Effect::LiquidGlassRegular)
                .effect(tauri::window::Effect::Sidebar)
                .state(tauri::window::EffectState::FollowsWindowActiveState)
                .build(),
        );
    match builder.build() {
        Ok(_window) => {
            #[cfg(target_os = "windows")]
            startup_fallback(_window.clone());
            #[cfg(target_os = "windows")]
            if let Ok(handle) = _window.hwnd() {
                window_chrome::round_corners(handle.0, true, _window.scale_factor().unwrap_or(1.0));
            }
            Ok(())
        }
        Err(error) => {
            state.0.lock_recover().windows.remove(&label);
            Err(error.to_string())
        }
    }
}

#[tauri::command]
fn window_has_mica() -> bool {
    #[cfg(target_os = "windows")]
    return window_chrome::mica_supported();
    #[cfg(not(target_os = "windows"))]
    false
}

#[cfg(target_os = "macos")]
struct MacShortcuts([tauri::menu::MenuItem<tauri::Wry>; 4]);

#[tauri::command]
async fn update_mac_shortcuts(window: WebviewWindow, shortcuts: [String; 4]) -> Reply<()> {
    #[cfg(target_os = "macos")]
    if window.is_focused().unwrap_or(false) || window.label() == "main" {
        let menu = window.state::<MacShortcuts>();
        for item in &menu.0 {
            item.set_accelerator(None::<&str>)
                .map_err(|error| error.to_string())?;
        }
        for (item, shortcut) in menu.0.iter().zip(shortcuts) {
            item.set_accelerator(Some(shortcut.replace("Meta+", "Cmd+")))
                .map_err(|error| error.to_string())?;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, shortcuts);
    Ok(())
}

#[cfg(target_os = "macos")]
fn install_mac_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    use tauri::Emitter;

    let settings = MenuItem::with_id(
        app,
        "kavro-settings",
        "设置…",
        true,
        Some("CmdOrCtrl+Comma"),
    )?;
    let close_tab = MenuItem::with_id(
        app,
        "kavro-close-tab",
        "关闭标签",
        true,
        Some("CmdOrCtrl+W"),
    )?;
    let new_host = MenuItem::with_id(
        app,
        "kavro-new-host",
        "新建连接…",
        true,
        Some("CmdOrCtrl+Shift+N"),
    )?;
    let new_tab = MenuItem::with_id(app, "kavro-new-tab", "新建标签", true, Some("CmdOrCtrl+T"))?;
    let fullscreen = MenuItem::with_id(
        app,
        "kavro-fullscreen",
        "切换全屏",
        true,
        Some("Ctrl+CmdOrCtrl+F"),
    )?;
    let app_items = Submenu::with_items(
        app,
        "Kavro",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file = Submenu::with_items(app, "文件", true, &[&new_host, &new_tab, &close_tab])?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &fullscreen,
        ],
    )?;
    app.set_menu(Menu::with_items(app, &[&app_items, &file, &edit, &window])?)?;
    app.manage(MacShortcuts([close_tab, new_host, new_tab, fullscreen]));
    app.on_menu_event(|app, event| {
        let action = match event.id().as_ref() {
            "kavro-settings" => "settings",
            "kavro-close-tab" => "close-tab",
            "kavro-new-host" => "new-host",
            "kavro-new-tab" => "new-tab",
            "kavro-fullscreen" => "fullscreen",
            _ => return,
        };
        if let Some(window) = app
            .webview_windows()
            .into_values()
            .find(|window| window.is_focused().unwrap_or(false))
        {
            let _ = window.emit_to(
                tauri::EventTarget::window(window.label()),
                "kavro-menu",
                action,
            );
        }
    });
    Ok(())
}

#[tauri::command]
async fn pick_local_path(
    app: AppHandle,
    directory: bool,
    initial_directory: Option<String>,
    title: Option<String>,
) -> Reply<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let (send, receive) = tokio::sync::oneshot::channel();
    let callback = move |path| {
        let _ = send.send(path);
    };
    let mut picker = app.dialog().file();
    if let Some(path) = initial_directory
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_dir())
    {
        picker = picker.set_directory(path);
    }
    if let Some(title) = title {
        picker = picker.set_title(title);
    }
    if directory {
        picker.pick_folder(callback);
    } else {
        picker.pick_file(callback);
    }
    receive
        .await
        .map_err(|error| error.to_string())?
        .map(|path| {
            path.into_path()
                .map(|path| path.to_string_lossy().into_owned())
                .map_err(|error| error.to_string())
        })
        .transpose()
}

#[tauri::command]
fn runtime_platform() -> (&'static str, &'static str) {
    (std::env::consts::OS, std::env::consts::ARCH)
}

#[tauri::command]
fn can_install_update() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

#[tauri::command]
async fn linux_install_package() -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        if can_install_update() {
            return None;
        }
        return tokio::task::spawn_blocking(|| {
            use std::process::Command;
            let kind = if Command::new("dpkg-query")
                .args(["-W", "-f=${Status}", "kavro"])
                .output()
                .is_ok_and(|result| result.stdout == b"install ok installed")
            {
                "deb"
            } else if std::env::current_exe().is_ok_and(|exe| {
                Command::new("rpm")
                    .arg("-qf")
                    .arg(exe)
                    .output()
                    .is_ok_and(|result| result.status.success())
            }) {
                "rpm"
            } else {
                return None;
            };
            Some(format!("{kind}-{}", std::env::consts::ARCH))
        })
        .await
        .ok()
        .flatten();
    }
    #[cfg(not(target_os = "linux"))]
    None
}

#[tauri::command]
async fn read_ssh_credential(
    profile: String,
    identity: credentials::Identity,
) -> Reply<Option<String>> {
    credentials::read(profile, identity, false).await
}

#[tauri::command]
async fn has_ssh_credential(
    profile: String,
    identity: credentials::Identity,
    background: Option<bool>,
) -> Reply<bool> {
    credentials::read(profile, identity, background.unwrap_or(false))
        .await
        .map(|secret| secret.is_some())
}

#[tauri::command]
async fn save_ssh_credential(
    profile: String,
    identity: credentials::Identity,
    secret: String,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let result = credentials::remember(profile.clone(), identity, secret).await;
    state.0.lock_recover().invalidate_credentials(profile);
    result
}

#[tauri::command]
async fn test_ssh(host: ssh::Connection) -> Reply<ssh::OpenResult> {
    match ssh::Remote::connect(host, |_| {}).await? {
        Ok(_) => Ok(ssh::OpenResult::Connected {
            credential_warning: None,
        }),
        Err(result) => Ok(result),
    }
}

fn terminal_log_path(
    app: &AppHandle,
    configured: Option<String>,
) -> Reply<Option<std::path::PathBuf>> {
    configured
        .map(|directory| {
            if directory.trim().is_empty() {
                app.path().app_log_dir().map_err(|error| error.to_string())
            } else {
                let path = files::local_path(directory.trim());
                if path.is_absolute() {
                    Ok(path)
                } else {
                    Err("请输入绝对路径".into())
                }
            }
        })
        .transpose()
}

#[tauri::command]
fn default_terminal_log_directory(app: AppHandle) -> Reply<String> {
    app.path()
        .app_log_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn open_ssh(
    id: String,
    host: ssh::Connection,
    fresh_transport: Option<bool>,
    enhanced: Option<bool>,
    follow_file_colors: Option<bool>,
    compact_prompt: Option<bool>,
    log_directory: Option<String>,
    plain_logs: Option<bool>,
    window: WebviewWindow,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<ssh::OpenResult> {
    let identity = host.identity();
    let fresh = host.requests_fresh_authentication();
    let (generation, reused) = {
        let sessions = state.0.lock_recover();
        if !sessions.accepts_terminals(window.label()) {
            return Err("窗口已关闭".into());
        }
        let generation = identity.as_ref().map_or(0, |identity| {
            sessions.credential_generation(&identity.profile)
        });
        let reused = identity
            .as_ref()
            .filter(|_| !fresh && !fresh_transport.unwrap_or(false))
            .and_then(|identity| sessions.reusable_remote(window.label(), identity, generation));
        (generation, reused)
    };
    let options = terminal::OpenOptions {
        id: &id,
        size: (cols, rows),
        container: None,
        enhanced: enhanced.unwrap_or(true),
        follow_file_colors: follow_file_colors.unwrap_or(true),
        compact_prompt: compact_prompt.unwrap_or(true),
        log_directory: terminal_log_path(window.app_handle(), log_directory),
        plain_logs: plain_logs.unwrap_or(true),
        window: window.label(),
    };
    let report = |stage| {
        let _ = events.send(TerminalEvent::Startup(stage));
    };
    if let (Some(remote), Some(identity)) = (reused, identity.as_ref()) {
        report(ssh::StartupStage::ReusingConnection);
        if terminal::open_ssh(
            options.clone(),
            events.clone(),
            remote,
            Some((&identity.profile, generation)),
            &state,
        )
        .await
        .is_ok()
        {
            return Ok(ssh::OpenResult::Connected {
                credential_warning: None,
            });
        }
        if !state.0.lock_recover().accepts_terminals(window.label()) {
            return Err("窗口已关闭".into());
        }
    }
    let generation = identity.as_ref().map_or(0, |identity| {
        state
            .0
            .lock_recover()
            .credential_generation(&identity.profile)
    });
    let (mut remote, credential_warning) = match ssh::Remote::connect(host, report).await? {
        Ok(result) => result,
        Err(result) => return Ok(result),
    };
    if let Some(identity) = identity {
        let mut sessions = state.0.lock_recover();
        let current = sessions.credential_generation(&identity.profile);
        if generation == current && sessions.accepts_terminals(window.label()) {
            let generation = if fresh {
                sessions.invalidate_credentials(identity.profile.clone())
            } else {
                generation
            };
            remote.allow_reuse(identity, generation);
        }
    }
    terminal::open_ssh(options, events, Arc::new(remote), None, &state).await?;
    Ok(ssh::OpenResult::Connected { credential_warning })
}

#[tauri::command]
async fn forget_ssh_credential(profile: String, state: State<'_, Workspace>) -> Reply<()> {
    let result = credentials::forget(profile.clone()).await;
    state.0.lock_recover().invalidate_credentials(profile);
    result
}

#[tauri::command]
async fn split_ssh(
    id: String,
    source: String,
    enhanced: Option<bool>,
    follow_file_colors: Option<bool>,
    compact_prompt: Option<bool>,
    log_directory: Option<String>,
    plain_logs: Option<bool>,
    window: WebviewWindow,
    cols: u16,
    rows: u16,
    container: Option<String>,
    events: Channel<TerminalEvent>,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let remote = state.remote(&source)?;
    let options = terminal::OpenOptions {
        id: &id,
        size: (cols, rows),
        container,
        enhanced: enhanced.unwrap_or(true),
        follow_file_colors: follow_file_colors.unwrap_or(true),
        compact_prompt: compact_prompt.unwrap_or(true),
        log_directory: terminal_log_path(window.app_handle(), log_directory),
        plain_logs: plain_logs.unwrap_or(true),
        window: window.label(),
    };
    terminal::open_ssh(options, events, remote, None, &state).await
}

#[tauri::command]
async fn terminal_input(
    request: tauri::ipc::Request<'_>,
    window: WebviewWindow,
    state: State<'_, Workspace>,
) -> Reply<()> {
    let (id, bytes) = terminal::read_input_request(&request)?;
    terminal::send(id, window.label(), terminal::Input::Write(bytes), &state).await
}

#[tauri::command]
async fn terminal_resize(
    id: String,
    cols: u16,
    rows: u16,
    window: WebviewWindow,
    state: State<'_, Workspace>,
) -> Reply<()> {
    terminal::send(
        &id,
        window.label(),
        terminal::Input::Resize(cols, rows),
        &state,
    )
    .await
}

#[tauri::command]
fn acknowledge_terminal_output(
    id: String,
    bytes: usize,
    window: WebviewWindow,
    state: State<'_, Workspace>,
) {
    if let Some(session) = state
        .0
        .lock_recover()
        .entries
        .get(&id)
        .filter(|entry| entry.window == window.label())
    {
        session.output_flow.acknowledge(bytes);
    }
}

#[tauri::command]
fn close_terminal(id: String, state: State<'_, Workspace>, streams: State<'_, logs::Streams>) {
    state.0.lock_recover().entries.remove(&id);
    streams.close_session(&id);
}

#[tauri::command]
async fn list_files(
    id: Option<String>,
    path: String,
    timeout: Option<u16>,
    window: WebviewWindow,
    state: State<'_, Workspace>,
    reads: State<'_, DirectoryReads>,
) -> Reply<files::Directory> {
    let key = (window.label().to_owned(), id.is_some());
    let cancel = Arc::new(tokio::sync::Notify::new());
    if let Some(previous) = reads.0.lock_recover().insert(key.clone(), cancel.clone()) {
        previous.notify_one();
    }
    let read = async {
        let load = async {
            match id {
                Some(id) => state.remote(&id)?.list_directory(&path).await,
                None => files::list_local(&path).await,
            }
        };
        match timeout.unwrap_or(60).min(600) {
            0 => load.await,
            seconds => tokio::time::timeout(std::time::Duration::from_secs(seconds.into()), load)
                .await
                .map_err(|_| "读取文件目录超时".to_owned())?,
        }
    };
    let result = tokio::select! {
        _ = cancel.notified() => Err("目录读取已取消".into()),
        result = read => result,
    };
    let mut current = reads.0.lock_recover();
    if current
        .get(&key)
        .is_some_and(|entry| Arc::ptr_eq(entry, &cancel))
    {
        current.remove(&key);
    }
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardFile {
    name: String,
    local_dir: String,
}

#[tauri::command]
async fn read_clipboard_files() -> Reply<Vec<ClipboardFile>> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard =
            arboard::Clipboard::new().map_err(|error| format!("无法读取系统剪贴板 · {error}"))?;
        let paths = match clipboard.get().file_list() {
            Ok(paths) => paths,
            Err(arboard::Error::ContentNotAvailable) => return Ok(Vec::new()),
            Err(error) => return Err(format!("无法读取剪贴板文件 · {error}")),
        };
        let mut seen = HashSet::new();
        paths
            .into_iter()
            .filter(|path| seen.insert(path.clone()))
            .map(|path| {
                let name = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .filter(|name| files::valid_name(name))
                    .ok_or("剪贴板包含不支持的文件名")?;
                let local_dir = path
                    .parent()
                    .filter(|parent| parent.is_absolute())
                    .and_then(|parent| parent.to_str())
                    .ok_or("剪贴板包含无效的本地路径")?;
                Ok(ClipboardFile {
                    name: name.to_owned(),
                    local_dir: local_dir.to_owned(),
                })
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn folder_sizes(
    id: Option<String>,
    sources: Vec<files::TransferSource>,
    token: String,
    window: WebviewWindow,
    state: State<'_, Workspace>,
    transfers: State<'_, Transfers>,
) -> Reply<Vec<(usize, u64)>> {
    let remote = id.as_deref().map(|id| state.remote(id)).transpose()?;
    let cancel = CancellationToken::new();
    register_transfer(&transfers, &token, window.label(), &cancel)?;
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("传输已取消".into()),
        result = async {
            let sftp = match &remote {
                Some(remote) => Some(remote.sftp().await?),
                None => None,
            };
            files::folder_sizes(sftp, sources).await
        } => result,
    };
    transfers.0.lock_recover().remove(&token);
    result
}

fn register_transfer(
    transfers: &Transfers,
    token: &str,
    window: &str,
    cancel: &CancellationToken,
) -> Reply<()> {
    let mut active = transfers.0.lock_recover();
    if active.contains_key(token) {
        return Err("传输已在进行".into());
    }
    active.insert(
        token.to_owned(),
        ActiveTransfer {
            window: window.to_owned(),
            cancel: cancel.clone(),
        },
    );
    Ok(())
}

#[tauri::command]
async fn upload_batch(
    id: String,
    local_dir: String,
    remote_dir: String,
    names: Vec<String>,
    token: String,
    window: WebviewWindow,
    progress: Channel<files::Progress>,
    states: Channel<(usize, String)>,
    state: State<'_, Workspace>,
    transfers: State<'_, Transfers>,
) -> Reply<Vec<Option<String>>> {
    let remote = state.remote(&id)?;
    let cancel = CancellationToken::new();
    register_transfer(&transfers, &token, window.label(), &cancel)?;
    let result = async {
        files::upload_batch(
            remote.sftp().await?,
            &remote.host_fingerprint,
            &local_dir,
            &remote_dir,
            names,
            progress,
            Some(states),
            transfers.flow(window.label()).for_session(&remote),
            &cancel,
        )
        .await
    }
    .await;
    transfers.0.lock_recover().remove(&token);
    result
}

#[tauri::command]
async fn transfer_file(
    id: String,
    local_dir: String,
    remote_dir: String,
    name: String,
    upload: bool,
    overwrite: bool,
    token: String,
    staged: Option<String>,
    window: WebviewWindow,
    files: State<'_, DroppedFiles>,
    progress: Channel<files::Progress>,
    state: State<'_, Workspace>,
    transfers: State<'_, Transfers>,
) -> Reply<files::TransferReport> {
    let stage = if let Some(staged) = staged {
        let mut stages = files.0.lock_recover();
        if !upload
            || !stages
                .get(&staged)
                .is_some_and(|file| file.window == window.label() && file.name == name)
        {
            return Err("找不到暂存的上传文件".into());
        }
        let DroppedFile { folder, file, .. } = stages.remove(&staged).ok_or("上传已取消")?;
        drop(file);
        Some(folder)
    } else {
        None
    };
    let local_dir = stage
        .as_ref()
        .map(|folder| folder.path().to_string_lossy().into_owned())
        .unwrap_or(local_dir);
    let remote = state.remote(&id)?;
    let cancel = CancellationToken::new();
    register_transfer(&transfers, &token, window.label(), &cancel)?;
    let result = async {
        files::transfer(
            remote.sftp().await?,
            &remote.host_fingerprint,
            &local_dir,
            &remote_dir,
            &name,
            upload,
            overwrite,
            progress,
            transfers.flow(window.label()).for_session(&remote),
            &cancel,
        )
        .await
    }
    .await;
    transfers.0.lock_recover().remove(&token);
    result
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
async fn delete_files(
    id: Option<String>,
    directory: String,
    items: Vec<files::DeleteItem>,
    progress: Channel<files::DeleteProgress>,
    state: State<'_, Workspace>,
) -> Reply<Vec<Option<String>>> {
    let remote = id.as_deref().map(|id| state.remote(id)).transpose()?;
    if let Some(remote) = &remote {
        if let Some(errors) = files_delete::try_fast_remote_delete(remote, &directory, &items).await
        {
            let total = errors.len();
            let _ = progress.send(files::DeleteProgress {
                processed: total,
                deleted: total,
            });
            return Ok(errors);
        }
    }
    let sftp = match &remote {
        Some(remote) => Some(remote.sftp().await?),
        None => None,
    };
    Ok(files::delete_files(sftp, &directory, items, progress).await)
}

#[tauri::command]
async fn move_file(
    id: Option<String>,
    directory: String,
    destination: String,
    name: String,
    state: State<'_, Workspace>,
) -> Reply<()> {
    match id {
        Some(id) => {
            files::move_file(
                Some(state.remote(&id)?.sftp().await?),
                &directory,
                &destination,
                &name,
            )
            .await
        }
        None => files::move_file(None, &directory, &destination, &name).await,
    }
}

#[tauri::command]
async fn file_mode(
    id: Option<String>,
    directory: String,
    name: String,
    state: State<'_, Workspace>,
) -> Reply<files::FileMode> {
    match id {
        Some(id) => {
            files::file_mode(Some(state.remote(&id)?.sftp().await?), &directory, &name).await
        }
        None => files::file_mode(None, &directory, &name).await,
    }
}

#[tauri::command]
async fn change_file_mode(
    id: Option<String>,
    directory: String,
    name: String,
    mode: u32,
    recursive: bool,
    state: State<'_, Workspace>,
) -> Reply<()> {
    match id {
        Some(id) => {
            files::change_file_mode(
                Some(state.remote(&id)?.sftp().await?),
                &directory,
                &name,
                mode,
                recursive,
            )
            .await
        }
        None => files::change_file_mode(None, &directory, &name, mode, recursive).await,
    }
}

#[tauri::command]
async fn read_shortcut_script(path: String) -> Reply<String> {
    files::read_shortcut_script(&path).await
}

#[tauri::command]
async fn export_shortcut_script(
    app: tauri::AppHandle,
    name: String,
    text: String,
) -> Reply<bool> {
    files::export_shortcut_script(app, &name, &text).await
}

#[tauri::command]
async fn cleanup_shortcut_scripts(id: String, state: State<'_, Workspace>) -> Reply<()> {
    files::cleanup_shortcut_scripts(&*state.remote(&id)?).await
}

#[tauri::command]
async fn stage_shortcut_script(
    id: String,
    name: String,
    text: String,
    state: State<'_, Workspace>,
) -> Reply<String> {
    files::stage_shortcut_script(&*state.remote(&id)?, &name, &text).await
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
    let remote = state.remote(&id)?;
    files::save_remote_text(
        remote.sftp().await?,
        &remote.host_fingerprint,
        &directory,
        &name,
        &previous,
        &text,
    )
    .await
}

#[tauri::command]
async fn host_metrics(id: String, state: State<'_, Workspace>) -> Reply<Option<ssh::Metrics>> {
    state.remote(&id)?.metrics().await
}

#[tauri::command]
async fn docker_list(
    id: String,
    images: bool,
    state: State<'_, Workspace>,
) -> Reply<Option<Vec<serde_json::Value>>> {
    state.remote(&id)?.docker_list(images).await
}

#[tauri::command]
async fn docker_pull(id: String, reference: String, state: State<'_, Workspace>) -> Reply<()> {
    state.remote(&id)?.docker_pull(&reference).await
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

async fn exit_terminals(app: &AppHandle, label: Option<&str>) {
    let mut waiting = tokio::task::JoinSet::new();
    {
        let workspace = app.state::<Workspace>();
        let sessions = workspace.0.lock_recover();
        for session in sessions
            .entries
            .values()
            .filter(|session| label.is_none_or(|label| session.window == label))
        {
            session.shutdown.send_if_modified(|closing| {
                let first_request = !*closing;
                *closing = true;
                first_request
            });
            let shutdown = session.shutdown.clone();
            waiting.spawn(async move { shutdown.closed().await });
        }
    }
    app.state::<local_terminal::LocalTerminals>()
        .request_exit(label, &mut waiting);
    let _ = tokio::time::timeout(EXIT_GRACE, async {
        while waiting.join_next().await.is_some() {}
    })
    .await;
}

fn main() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WAYLAND_DISPLAY").is_some_and(|display| !display.is_empty())
        && std::path::Path::new("/sys/module/nvidia").is_dir()
        && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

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
        .manage(local_terminal::LocalTerminals::default())
        .manage(settings::Config::default())
        .manage(logs::Streams::default())
        .manage(Transfers::default())
        .manage(DirectoryReads::default())
        .manage(DroppedFiles::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_local_data_dir() {
                storage::init(dir);
            }
            #[cfg(target_os = "macos")]
            install_mac_menu(app.handle())?;
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                startup_fallback(window.clone());
                window.set_decorations(false)?;
                if let Ok(handle) = window.hwnd() {
                    window_chrome::round_corners(
                        handle.0,
                        true,
                        window.scale_factor().unwrap_or(1.0),
                    );
                }
            }
            app.state::<Workspace>()
                .0
                .lock()
                .unwrap()
                .windows
                .insert("main".into());
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "windows")]
            if matches!(
                event,
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
            ) {
                if let Ok(handle) = window.hwnd() {
                    let rounded = !window.is_maximized().unwrap_or(false)
                        && !window.is_fullscreen().unwrap_or(false);
                    window_chrome::round_corners(
                        handle.0,
                        rounded,
                        window.scale_factor().unwrap_or(1.0),
                    );
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let state = window.state::<Workspace>();
                let mut sessions = state.0.lock_recover();
                if sessions.closing.insert(window.label().into()) && !sessions.quitting {
                    let window = window.clone();
                    tauri::async_runtime::spawn(async move {
                        #[cfg(target_os = "windows")]
                        if let Some(view) = window.app_handle().get_webview_window(window.label()) {
                            if let Ok(Some(bounds)) = window_bounds(view.clone()) {
                                if let Err(error) = window
                                    .state::<settings::Config>()
                                    .remember_frame(window.label(), bounds, frame_path(&view))
                                {
                                    eprintln!("Window state: {error}");
                                }
                            }
                        }
                        exit_terminals(window.app_handle(), Some(window.label())).await;
                        if window.destroy().is_err() {
                            window
                                .state::<Workspace>()
                                .0
                                .lock()
                                .unwrap()
                                .closing
                                .remove(window.label());
                        }
                    });
                }
            }
            if matches!(event, WindowEvent::Destroyed) {
                remote_db::sessions::close(window.label(), None);
                window
                    .state::<settings::Config>()
                    .window_destroyed(window.label());
                let state = window.state::<Workspace>();
                let mut sessions = state.0.lock_recover();
                sessions.windows.remove(window.label());
                sessions.closing.remove(window.label());
                sessions
                    .entries
                    .retain(|_, session| session.window != window.label());
                drop(sessions);
                window
                    .state::<local_terminal::LocalTerminals>()
                    .close(Some(window.label()));
                window.state::<logs::Streams>().close_window(window.label());
                window
                    .state::<DirectoryReads>()
                    .0
                    .lock_recover()
                    .retain(|(label, _), cancel| {
                        if label != window.label() {
                            return true;
                        }
                        cancel.notify_one();
                        false
                    });
                window
                    .state::<Transfers>()
                    .1
                    .lock_recover()
                    .remove(window.label());
                for transfer in window.state::<Transfers>().0.lock_recover().values() {
                    if transfer.window == window.label() {
                        transfer.cancel.cancel();
                    }
                }
                window
                    .state::<DroppedFiles>()
                    .0
                    .lock()
                    .unwrap()
                    .retain(|_, file| file.window != window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            database_inspect,
            remote_db::remote_read,
            db_cancel::cancel_db_query,
            remote_db::browse::database_document,
            remote_db::remote_disconnect,
            remote_db::grid::database_changes,
            remote_db::remote_execute,
            remote_db::batch::database_batch,
            database_query,
            open_host_window,
            apply_window_preset,
            forget_frame,
            reveal_workspace,
            window_bounds,
            window_has_mica,
            update_mac_shortcuts,
            settings::load_config,
            settings::patch_config,
            settings::reveal_config,
            settings::config_path,
            settings::choose_config_location,
            settings::read_config_revision,
            settings::restore_config,
            settings::config_editing,
            settings::local_backup,
            github::github_read,
            github::github_saved_token,
            github::sync_saved_passphrase,
            credentials::collect_sync_passwords,
            credentials::match_sync_passwords,
            credentials::restore_sync_passwords,
            credentials::read_db_credential,
            credentials::save_db_credential,
            credentials::forget_db_credential,
            github::github_sync_repository,
            ai::ai_chat_completion,
            github::test_network_proxy,
            github::github_write,
            github::github_device_start,
            github::github_device_poll,
            runtime_platform,
            can_install_update,
            linux_install_package,
            pick_local_path,
            ssh_config::inspect_ssh_config,
            read_ssh_credential,
            has_ssh_credential,
            save_ssh_credential,
            test_ssh,
            latency::measure_ssh_latency,
            local_terminal::open_local_terminal,
            local_terminal::local_terminal_input,
            local_terminal::local_terminal_resize,
            local_terminal::close_local_terminal,
            open_ssh,
            forget_ssh_credential,
            split_ssh,
            terminal_input,
            terminal_resize,
            close_terminal,
            acknowledge_terminal_output,
            default_terminal_log_directory,
            list_files,
            upload_batch,
            transfer_file,
            folder_sizes,
            read_clipboard_files,
            configure_flow,
            cancel_transfer,
            start_dropped_file,
            append_dropped_file,
            discard_dropped_file,
            change_file,
            delete_files,
            move_file,
            file_mode,
            change_file_mode,
            read_shortcut_script,
            export_shortcut_script,
            stage_shortcut_script,
            cleanup_shortcut_scripts,
            read_remote_text,
            save_remote_text,
            host_metrics,
            docker_list,
            docker_pull,
            logs::docker_logs,
            logs::follow_docker_logs,
            logs::stop_docker_logs,
            logs::export_docker_logs,
            docker_run,
            docker_run_preview,
            docker_image_users,
            docker_action
        ])
        .build(tauri::generate_context!())
        .expect("could not start Kavro")
        .run(|app, event| {
            let RunEvent::ExitRequested { api, code, .. } = event else {
                return;
            };
            if code == Some(tauri::RESTART_EXIT_CODE) {
                return;
            }
            let state = app.state::<Workspace>();
            let mut sessions = state.0.lock_recover();
            if sessions.exit_ready || sessions.windows.is_empty() {
                return;
            }
            api.prevent_exit();
            if sessions.quitting {
                return;
            }
            sessions.quitting = true;
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                exit_terminals(&app, None).await;
                app.state::<Workspace>().0.lock_recover().entries.clear();
                app.state::<local_terminal::LocalTerminals>().close(None);
                for window in app.webview_windows().into_values() {
                    let _ = window.destroy();
                }
                app.state::<Workspace>().0.lock_recover().exit_ready = true;
                app.exit(code.unwrap_or(0));
            });
        });
}
