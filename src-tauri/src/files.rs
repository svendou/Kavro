use crate::lock::MutexExt;
use futures_util::{stream, StreamExt};
use russh_sftp::{
    client::{error::Error as SftpError, SftpSession},
    protocol::{OpenFlags, SftpString, StatusCode},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc, LazyLock, Mutex, Weak,
    },
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::ipc::Channel;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use tokio_util::sync::CancellationToken;

use crate::Reply;

#[path = "file_policy.rs"]
mod file_policy;
#[path = "resume.rs"]
mod resume;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    dir: bool,
    bytes: Option<u64>,
    modified: Option<u64>,
}

#[derive(Serialize)]
pub struct Directory {
    path: String,
    parent: Option<String>,
    entries: Vec<Entry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    copied: u64,
    total: u64,
    completed_files: usize,
    transferred_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_files: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    active_files: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recent_done: Option<Vec<String>>,
}

#[derive(Default, Clone)]
pub struct Flow {
    limits: Arc<Mutex<(bool, u64, Option<Instant>)>>,
    remote: Option<Weak<crate::ssh::Remote>>,
}

impl Flow {
    pub fn for_session(mut self, remote: &Arc<crate::ssh::Remote>) -> Self {
        self.remote = Some(Arc::downgrade(remote));
        self
    }
    pub fn configure(&self, paused: bool, limit: u64) {
        *self.limits.lock_recover() = (paused, limit, None);
    }

    async fn acquire(&self, bytes: usize) {
        loop {
            let delay = {
                let mut state = self.limits.lock_recover();
                let now = Instant::now();
                if state.0 {
                    Duration::from_millis(100)
                } else if state.1 == 0 {
                    return;
                } else if let Some(deadline) = state.2.filter(|t| *t > now) {
                    (deadline - now).min(Duration::from_millis(100))
                } else {
                    state.2 = Some(now + Duration::from_secs_f64(bytes as f64 / state.1 as f64));
                    return;
                }
            };
            tokio::time::sleep(delay).await;
        }
    }
}

struct TransferProgress {
    flow: Flow,
    reported: std::sync::Mutex<Option<Instant>>,
    events: Channel<Progress>,
    completed_files: AtomicUsize,
    transferred_bytes: AtomicU64,
    total_files: AtomicUsize,
    total_bytes: AtomicU64,
    active_files: std::sync::Mutex<Vec<String>>,
    pending_done: std::sync::Mutex<Vec<String>>,
}

impl TransferProgress {
    fn new(flow: Flow, events: Channel<Progress>) -> Self {
        Self {
            flow,
            reported: std::sync::Mutex::new(None),
            events,
            completed_files: AtomicUsize::new(0),
            transferred_bytes: AtomicU64::new(0),
            total_files: AtomicUsize::new(0),
            total_bytes: AtomicU64::new(0),
            active_files: std::sync::Mutex::new(Vec::new()),
            pending_done: std::sync::Mutex::new(Vec::new()),
        }
    }

    fn set_totals(&self, files: usize, bytes: u64) {
        self.total_files.store(files, Ordering::Relaxed);
        self.total_bytes.store(bytes, Ordering::Relaxed);
        self.emit(0, 0, true);
    }

    fn emit(&self, copied: u64, total: u64, force: bool) {
        {
            let mut last = self.reported.lock_recover();
            if !force && last.is_some_and(|t| t.elapsed() < Duration::from_millis(100)) {
                return;
            }
            *last = Some(Instant::now());
        }
        let tf = self.total_files.load(Ordering::Relaxed);
        let tb = self.total_bytes.load(Ordering::Relaxed);
        let active: Vec<String> = {
            let guard = self.active_files.lock_recover();
            guard.iter().take(8).cloned().collect()
        };
        let done: Vec<String> = {
            let mut guard = self.pending_done.lock_recover();
            std::mem::take(&mut *guard)
        };
        let _ = self.events.send(Progress {
            copied,
            total,
            completed_files: self.completed_files.load(Ordering::Relaxed),
            transferred_bytes: self.transferred_bytes.load(Ordering::Relaxed),
            total_files: (tf > 0).then_some(tf),
            total_bytes: (tb > 0).then_some(tb),
            active_files: (!active.is_empty()).then_some(active),
            recent_done: (!done.is_empty()).then_some(done),
        });
    }

    fn send(&self, copied: u64, total: u64) {
        self.emit(copied, total, false);
    }

    fn start_file(&self, rel: &str) {
        {
            let mut guard = self.active_files.lock_recover();
            guard.push(rel.to_owned());
        }
        self.emit(0, 0, false);
    }

    fn finish_file(&self, rel: &str, ok: bool) {
        {
            let mut guard = self.active_files.lock_recover();
            if let Some(pos) = guard.iter().position(|item| item == rel) {
                guard.remove(pos);
            }
        }
        if ok {
            self.completed_files.fetch_add(1, Ordering::Relaxed);
            self.pending_done.lock_recover().push(rel.to_owned());
        }
        self.emit(0, 0, false);
    }

    fn flush(&self) {
        self.emit(0, 0, true);
    }

    fn complete_file(&self) {
        self.completed_files.fetch_add(1, Ordering::Relaxed);
        self.send(0, 0);
    }
}

fn sorted(mut entries: Vec<Entry>) -> Vec<Entry> {
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.cmp(&b.name)));
    entries
}

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn local_path(path: &str) -> PathBuf {
    if path.is_empty() || path == "~" {
        return home();
    }
    if let Some(tail) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        return home().join(tail);
    }
    PathBuf::from(path)
}

pub async fn list_local(path: &str) -> Reply<Directory> {
    #[cfg(target_os = "windows")]
    if path == "此电脑" {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetLogicalDrives() -> u32;
        }
        let drives = unsafe { GetLogicalDrives() };
        if drives == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        return Ok(Directory {
            path: path.into(),
            parent: None,
            entries: (0..26)
                .filter(|index| drives & (1 << index) != 0)
                .map(|index| Entry {
                    name: format!("{}:\\", (b'A' + index as u8) as char),
                    dir: true,
                    bytes: None,
                    modified: None,
                })
                .collect(),
        });
    }
    let path = tokio::fs::canonicalize(local_path(path))
        .await
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "windows")]
    let display = {
        let path = path.to_string_lossy();
        if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
            PathBuf::from(format!(r"\\{unc}"))
        } else {
            PathBuf::from(path.strip_prefix(r"\\?\").unwrap_or(&path))
        }
    };
    #[cfg(not(target_os = "windows"))]
    let display = path.clone();
    let mut list = tokio::fs::read_dir(&path)
        .await
        .map_err(|error| error.to_string())?;
    let mut entries = Vec::new();
    while let Some(entry) = list.next_entry().await.map_err(|error| error.to_string())? {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Ok(metadata) = tokio::fs::symlink_metadata(entry.path()).await else {
            continue;
        };
        if metadata.is_dir() || metadata.is_file() {
            entries.push(Entry {
                name,
                dir: metadata.is_dir(),
                bytes: metadata.is_file().then(|| metadata.len()),
                modified: metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|age| age.as_secs()),
            });
        }
    }
    let parent = display
        .parent()
        .map(|parent| parent.to_string_lossy().into_owned());
    #[cfg(target_os = "windows")]
    let parent = parent.or_else(|| Some("此电脑".into()));
    Ok(Directory {
        path: display.to_string_lossy().into_owned(),
        parent,
        entries: sorted(entries),
    })
}

pub async fn list_remote(sftp: &SftpSession, path: &str) -> Reply<Directory> {
    let target = if path.is_empty() || path == "~" {
        "."
    } else {
        path
    };
    let path = sftp
        .canonicalize(target)
        .await
        .map_err(|error| error.to_string())?
        .to_string();
    let mut entries = Vec::new();
    for item in sftp
        .read_dir(path.as_str())
        .await
        .map_err(|error| error.to_string())?
    {
        let name = item.file_name().to_string();
        if name == "." || name == ".." {
            continue;
        }
        let metadata = item.metadata();
        if metadata.is_dir() || metadata.is_regular() {
            entries.push(Entry {
                name,
                dir: metadata.is_dir(),
                bytes: metadata.is_regular().then(|| metadata.len()),
                modified: metadata.mtime.map(u64::from),
            });
        }
    }
    let parent = path
        .rsplit_once('/')
        .filter(|_| path != "/")
        .map(|(prefix, _)| {
            if prefix.is_empty() {
                "/".into()
            } else {
                prefix.into()
            }
        });
    Ok(Directory {
        path,
        parent,
        entries: sorted(entries),
    })
}

pub fn valid_name(name: &str) -> bool {
    if name.contains(['/', '\\', '\0'])
        || name == "."
        || name == ".."
        || !matches!(
            Path::new(name).components().next(),
            Some(Component::Normal(_))
        )
    {
        return false;
    }
    #[cfg(target_os = "windows")]
    {
        if name.ends_with(['.', ' ']) || name.contains([':', '<', '>', '"', '|', '?', '*']) {
            return false;
        }
        let stem = name
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        if matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || (["COM", "LPT"].iter().any(|prefix| stem.starts_with(prefix))
            && matches!(
                stem.get(3..),
                Some("0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
            ))
        {
            return false;
        }
    }
    true
}

async fn verified_offset(
    flow: &Flow,
    source: &mut (impl AsyncRead + Unpin),
    part: &mut (impl AsyncRead + Unpin),
    length: u64,
    total: u64,
) -> std::io::Result<bool> {
    if length > total {
        return Ok(false);
    }
    let mut left = length;
    let mut a = vec![0; 65536];
    let mut b = vec![0; 65536];
    while left > 0 {
        let n = left.min(65536) as usize;
        flow.acquire(n).await;
        source.read_exact(&mut a[..n]).await?;
        part.read_exact(&mut b[..n]).await?;
        if a[..n] != b[..n] {
            return Ok(false);
        }
        left -= n as u64;
    }
    Ok(true)
}

static ACTIVE_PARTS: LazyLock<Mutex<std::collections::HashSet<String>>> =
    LazyLock::new(Default::default);
struct Lease(String);
impl Drop for Lease {
    fn drop(&mut self) {
        ACTIVE_PARTS.lock_recover().remove(&self.0);
    }
}
fn lease(key: &str, size: u64) -> Option<Lease> {
    if size < 1048576 || !ACTIVE_PARTS.lock_recover().insert(key.to_owned()) {
        return None;
    }
    Some(Lease(key.to_owned()))
}

fn saved_part(key: &str) -> Option<String> {
    let name = crate::storage::checkpoint(key, None)?;
    if name.starts_with(".kavro-") && name.ends_with(".part") && valid_name(&name) {
        Some(name)
    } else {
        None
    }
}

async fn copy(
    offset: u64,
    reader: &mut (impl AsyncRead + Unpin),
    writer: &mut (impl AsyncWrite + Unpin),
    total: u64,
    progress: &TransferProgress,
) -> std::io::Result<()> {
    let mut last = Instant::now();
    let mut copied = offset;
    let mut buffer = vec![0; 64 * 1024];
    progress.send(copied, total);
    loop {
        let length = reader.read(&mut buffer).await?;
        if length == 0 {
            break;
        }
        progress.flow.acquire(length).await;
        writer.write_all(&buffer[..length]).await?;
        copied += length as u64;
        progress
            .transferred_bytes
            .fetch_add(length as u64, Ordering::Relaxed);
        if last.elapsed() >= Duration::from_millis(100) {
            progress.send(copied, total);
            last = Instant::now();
        }
    }
    if copied != total {
        return Err(std::io::Error::other("文件大小已变化，请重试"));
    }
    writer.flush().await?;
    writer.shutdown().await?;
    progress.send(copied, total);
    Ok(())
}

fn remote_path(dir: &str, name: &str) -> Reply<String> {
    if !valid_name(name) || !dir.starts_with('/') || dir.contains('\0') {
        return Err("无效的文件名或目录".into());
    }
    Ok(format!("{}/{name}", dir.trim_end_matches('/')))
}

fn missing(error: &SftpError) -> bool {
    matches!(error, SftpError::Status(status) if status.status_code == StatusCode::NoSuchFile)
}

async fn remote_metadata(
    sftp: &SftpSession,
    path: &str,
) -> Reply<Option<russh_sftp::protocol::FileAttributes>> {
    match sftp.symlink_metadata(path).await {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if missing(&error) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn remote_delete_error(action: &str, path: &SftpString, error: SftpError) -> String {
    let detail = match error {
        SftpError::Status(status) if status.status_code == StatusCode::PermissionDenied => {
            "当前 SSH 用户权限不足".into()
        }
        SftpError::Status(status)
            if status.status_code == StatusCode::Failure && status.error_message == "Failure" =>
        {
            "SFTP 服务器未提供具体原因".into()
        }
        error => error.to_string(),
    };
    format!("无法{action}「{path}」 · {detail}")
}

async fn remove_remote_file(sftp: &SftpSession, path: SftpString) -> Reply<()> {
    match sftp.remove_file(path.clone()).await {
        Ok(()) => Ok(()),
        Err(error) if missing(&error) => Ok(()),
        Err(error) => Err(remote_delete_error("删除文件", &path, error)),
    }
}

async fn delete_remote(
    sftp: &SftpSession,
    path: SftpString,
    recursive: bool,
    lanes: usize,
) -> Reply<()> {
    enum Pending {
        Inspect(SftpString),
        RemoveDirectory(SftpString),
    }

    // SFTP REMOVE unlinks a leaf without following links or descending into directories.
    if !recursive {
        return remove_remote_file(sftp, path).await;
    }
    let mut pending = vec![Pending::Inspect(path)];
    while let Some(item) = pending.pop() {
        let path = match item {
            Pending::Inspect(path) => path,
            Pending::RemoveDirectory(path) => {
                if let Err(error) = sftp.remove_dir(path.clone()).await {
                    if !missing(&error) {
                        return Err(remote_delete_error("删除目录", &path, error));
                    }
                }
                continue;
            }
        };
        // LSTAT keeps a symbolic link as a leaf, even when its target is a directory.
        let metadata = match sftp.symlink_metadata(path.clone()).await {
            Ok(metadata) => metadata,
            Err(error) if missing(&error) => continue,
            Err(error) => return Err(remote_delete_error("读取属性", &path, error)),
        };
        if !metadata.is_dir() {
            remove_remote_file(sftp, path).await?;
            continue;
        }

        // Empty directories can be removed even when read access was not granted.
        match sftp.remove_dir(path.clone()).await {
            Ok(()) => continue,
            Err(error) if missing(&error) => continue,
            Err(SftpError::Status(status))
                if recursive && status.status_code == StatusCode::Failure => {}
            Err(error) => return Err(remote_delete_error("删除目录", &path, error)),
        }
        let entries = match sftp.read_dir(path.clone()).await {
            Ok(entries) => entries,
            Err(error) if missing(&error) => continue,
            Err(error) => return Err(remote_delete_error("读取目录", &path, error)),
        };
        pending.push(Pending::RemoveDirectory(path.clone()));
        let mut files = Vec::new();
        for entry in entries {
            let name = entry.file_name();
            // Validate POSIX components without converting the server's filenames to UTF-8.
            if matches!(name.as_bytes(), b"" | b"." | b"..")
                || name.as_bytes().iter().any(|byte| matches!(byte, b'/' | 0))
            {
                return Err(format!("目录「{path}」包含无效的文件名"));
            }
            let metadata = entry.metadata();
            if metadata.is_regular() || metadata.is_symlink() {
                files.push(entry.path());
            } else {
                pending.push(Pending::Inspect(entry.path()));
            }
        }
        let mut deletions = stream::iter(files)
            .map(|path| remove_remote_file(sftp, path))
            .buffer_unordered(lanes);
        let mut failure = None;
        while let Some(result) = deletions.next().await {
            if let Err(error) = result {
                failure.get_or_insert(error);
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
    }
    Ok(())
}

async fn delete_local(path: PathBuf, recursive: bool) -> Reply<()> {
    use std::io::ErrorKind;

    let metadata = match tokio::fs::symlink_metadata(&path).await {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("无法读取「{}」 · {error}", path.display())),
    };
    #[cfg(windows)]
    let link_to_directory =
        std::os::windows::fs::FileTypeExt::is_symlink_dir(&metadata.file_type());
    #[cfg(not(windows))]
    let link_to_directory = false;

    let result = if recursive && metadata.is_dir() {
        tokio::fs::remove_dir_all(&path).await
    } else if metadata.is_dir() || link_to_directory {
        tokio::fs::remove_dir(&path).await
    } else {
        tokio::fs::remove_file(&path).await
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("无法删除「{}」 · {error}", path.display())),
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Change {
    Create {
        name: String,
    },
    CreateFile {
        name: String,
    },
    Rename {
        name: String,
        next: String,
    },
    Delete {
        name: String,
        #[serde(default)]
        recursive: bool,
    },
}

pub async fn change(sftp: Option<&SftpSession>, directory: &str, change: Change) -> Reply<()> {
    change_with_lanes(sftp, directory, change, 16).await
}

async fn change_with_lanes(
    sftp: Option<&SftpSession>,
    directory: &str,
    change: Change,
    lanes: usize,
) -> Reply<()> {
    if let Some(sftp) = sftp {
        match change {
            Change::Create { name } => sftp.create_dir(remote_path(directory, &name)?).await,
            Change::CreateFile { name } => {
                sftp.open_with_flags(
                    remote_path(directory, &name)?,
                    OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                )
                .await
                .map_err(|error| error.to_string())?
                .shutdown()
                .await
                .map_err(|error| error.to_string())?;
                return Ok(());
            }
            Change::Rename { name, next } => {
                if remote_metadata(sftp, &remote_path(directory, &next)?)
                    .await?
                    .is_some()
                {
                    return Err("目标名称已存在".into());
                }
                sftp.rename(
                    remote_path(directory, &name)?,
                    remote_path(directory, &next)?,
                )
                .await
            }
            Change::Delete { name, recursive } => {
                let path = remote_path(directory, &name)?;
                return delete_remote(sftp, path.into(), recursive, lanes).await;
            }
        }
        .map_err(|error| error.to_string())
    } else {
        let resolve = |name: &str| {
            if !valid_name(name) {
                return Err("无效的文件名".to_owned());
            }
            Ok(local_path(directory).join(name))
        };
        match change {
            Change::Create { name } => tokio::fs::create_dir(resolve(&name)?).await,
            Change::CreateFile { name } => tokio::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(resolve(&name)?)
                .await
                .map(|_| ()),
            Change::Rename { name, next } => {
                let source = resolve(&name)?;
                let target = resolve(&next)?;
                match tokio::fs::symlink_metadata(&target).await {
                    Ok(_) => return Err("目标名称已存在".into()),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(error.to_string()),
                }
                tokio::fs::rename(source, target).await
            }
            Change::Delete { name, recursive } => {
                return delete_local(resolve(&name)?, recursive).await
            }
        }
        .map_err(|error| error.to_string())
    }
}

#[derive(Deserialize)]
pub struct DeleteItem {
    name: String,
    recursive: bool,
}

impl DeleteItem {
    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn is_recursive(&self) -> bool {
        self.recursive
    }
}

#[derive(Serialize)]
pub struct DeleteProgress {
    pub processed: usize,
    pub deleted: usize,
}

pub async fn delete_files(
    sftp: Option<&SftpSession>,
    directory: &str,
    items: Vec<DeleteItem>,
    events: Channel<DeleteProgress>,
) -> Vec<Option<String>> {
    let mut errors = vec![None; items.len()];
    let (outer, inner) =
        file_policy::deletion_lanes(items.len(), items.iter().any(|item| item.recursive));
    let mut deletions = stream::iter(items.into_iter().enumerate())
        .map(|(index, item)| async move {
            let result = change_with_lanes(
                sftp,
                directory,
                Change::Delete {
                    name: item.name,
                    recursive: item.recursive,
                },
                inner,
            )
            .await;
            (index, result)
        })
        .buffer_unordered(outer);
    let mut processed = 0;
    let mut deleted = 0;
    let mut reported = Instant::now();
    while let Some((index, result)) = deletions.next().await {
        processed += 1;
        match result {
            Ok(()) => deleted += 1,
            Err(error) => errors[index] = Some(error),
        }
        if processed == errors.len() || reported.elapsed() >= Duration::from_millis(150) {
            let _ = events.send(DeleteProgress { processed, deleted });
            reported = Instant::now();
        }
    }
    errors
}

pub async fn move_file(
    sftp: Option<&SftpSession>,
    directory: &str,
    destination: &str,
    name: &str,
) -> Reply<()> {
    if directory == destination {
        return Err("文件已在此目录".into());
    }
    if let Some(sftp) = sftp {
        let source = remote_path(directory, name)?;
        let target = remote_path(destination, name)?;
        if remote_metadata(sftp, &target).await?.is_some() {
            return Err("目标目录已有同名项目".into());
        }
        // The SFTP v3 rename request fails if the destination already exists.
        sftp.rename(source, target)
            .await
            .map_err(|error| error.to_string())
    } else {
        if !valid_name(name) || directory == "此电脑" || destination == "此电脑" {
            return Err("无效的文件名或目录".into());
        }
        let source = local_path(directory).join(name);
        let target = local_path(destination).join(name);
        match tokio::task::spawn_blocking(move || rename_without_replacing(&source, &target)).await
        {
            Ok(Ok(())) => Ok(()),
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                Err("目标目录已有同名项目".into())
            }
            Ok(Err(error)) => Err(error.to_string()),
            Err(error) => Err(error.to_string()),
        }
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn rename_without_replacing(source: &Path, target: &Path) -> std::io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    renameat_with(CWD, source, CWD, target, RenameFlags::NOREPLACE).map_err(Into::into)
}

#[cfg(target_os = "windows")]
fn rename_without_replacing(source: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileW(source: *const u16, target: *const u16) -> i32;
    }

    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let source = wide(source);
    let target = wide(target);
    if unsafe { MoveFileW(source.as_ptr(), target.as_ptr()) } != 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[derive(Serialize)]
pub struct FileMode {
    mode: u32,
    dir: bool,
}

pub async fn file_mode(sftp: Option<&SftpSession>, directory: &str, name: &str) -> Reply<FileMode> {
    if let Some(sftp) = sftp {
        let path = remote_path(directory, name)?;
        let meta = remote_metadata(sftp, &path).await?.ok_or("文件已移除")?;
        if !meta.is_dir() && !meta.is_regular() {
            return Err("仅支持读取普通文件和文件夹的权限".into());
        }
        Ok(FileMode {
            mode: meta.permissions.ok_or("服务器没有返回文件权限")? & 0o7777,
            dir: meta.is_dir(),
        })
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if !valid_name(name) {
                return Err("无效的文件名".into());
            }
            let meta = tokio::fs::symlink_metadata(local_path(directory).join(name))
                .await
                .map_err(|error| error.to_string())?;
            if !meta.is_dir() && !meta.is_file() {
                return Err("仅支持读取普通文件和文件夹的权限".into());
            }
            Ok(FileMode {
                mode: meta.permissions().mode() & 0o7777,
                dir: meta.is_dir(),
            })
        }
        #[cfg(not(unix))]
        {
            Err("Windows 本地文件使用系统访问权限".into())
        }
    }
}

pub async fn change_file_mode(
    sftp: Option<&SftpSession>,
    directory: &str,
    name: &str,
    mode: u32,
    recursive: bool,
) -> Reply<()> {
    if mode > 0o777 {
        return Err("权限必须在 000 至 777 之间".into());
    }
    let mut queue = vec![(directory.to_owned(), name.to_owned(), false, 0)];
    let mut updated = 0;
    while let Some((dir, name, ready, depth)) = queue.pop() {
        let result = async {
            let existing = file_mode(sftp, &dir, &name).await?;
            if recursive && existing.dir && !ready {
                if depth >= 64 {
                    return Err("文件夹层级超过 64 层".into());
                }
                let path = if sftp.is_some() {
                    remote_path(&dir, &name)?
                } else {
                    local_path(&dir).join(&name).to_string_lossy().into_owned()
                };
                let entries = match sftp {
                    Some(sftp) => list_remote(sftp, &path).await?,
                    None => list_local(&path).await?,
                };
                queue.push((dir.clone(), name.clone(), true, depth));
                queue.extend(
                    entries
                        .entries
                        .into_iter()
                        .map(|entry| (path.clone(), entry.name, false, depth + 1)),
                );
                return Ok(false);
            }
            let permissions = (existing.mode & 0o7000) | mode;
            if let Some(sftp) = sftp {
                sftp.set_metadata(
                    remote_path(&dir, &name)?,
                    russh_sftp::protocol::FileAttributes {
                        permissions: Some(permissions),
                        ..Default::default()
                    },
                )
                .await
                .map_err(|error| error.to_string())?;
            } else {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    tokio::fs::set_permissions(
                        local_path(&dir).join(&name),
                        std::fs::Permissions::from_mode(permissions),
                    )
                    .await
                    .map_err(|error| error.to_string())?;
                }
                #[cfg(not(unix))]
                return Err("Windows 本地文件使用系统访问权限".into());
            }
            Ok::<_, String>(true)
        }
        .await;
        match result {
            Ok(true) => updated += 1,
            Ok(false) => (),
            Err(error) if updated > 0 => {
                return Err(format!("已修改 {updated} 项，在「{name}」处停止 · {error}"))
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

const MAX_EDIT_BYTES: usize = 1024 * 1024;
const COLLISION: &str = "KAVRO_TARGET_EXISTS";
const DIRECTORY_COLLISION: &str = "KAVRO_DIRECTORY_EXISTS";
type RemoteCommitLocks = HashMap<(String, String), Weak<tokio::sync::Mutex<()>>>;
static REMOTE_COMMITS: LazyLock<Mutex<RemoteCommitLocks>> = LazyLock::new(Mutex::default);

async fn lock_remote_commit(
    sftp: &SftpSession,
    fingerprint: &str,
    dir: &str,
    name: &str,
) -> Reply<tokio::sync::OwnedMutexGuard<()>> {
    let canonical_dir = sftp
        .canonicalize(dir)
        .await
        .map_err(|error| error.to_string())?;
    let path = remote_path(&canonical_dir.to_string(), name)?;
    let key = (fingerprint.to_owned(), path);
    let gate = {
        let mut pending = REMOTE_COMMITS.lock_recover();
        pending.retain(|_, lock| lock.strong_count() > 0);
        if let Some(gate) = pending.get(&key).and_then(Weak::upgrade) {
            gate
        } else {
            let gate = Arc::new(tokio::sync::Mutex::new(()));
            pending.insert(key, Arc::downgrade(&gate));
            gate
        }
    };
    Ok(gate.lock_owned().await)
}

async fn read_text(sftp: &SftpSession, path: &str) -> Reply<String> {
    let metadata = remote_metadata(sftp, path).await?.ok_or("远端文件已移除")?;
    if !metadata.is_regular() || metadata.len() > MAX_EDIT_BYTES as u64 {
        return Err("请选择不超过 1 MiB 的普通文本文件".into());
    }
    let mut bytes = Vec::new();
    sftp.open(path)
        .await
        .map_err(|error| error.to_string())?
        .take(MAX_EDIT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_EDIT_BYTES || bytes.contains(&0) {
        return Err("在线编辑仅支持不超过 1 MiB 的 UTF-8 文本".into());
    }
    String::from_utf8(bytes).map_err(|_| "在线编辑仅支持 UTF-8 文本".to_owned())
}

pub async fn read_remote_text(sftp: &SftpSession, directory: &str, name: &str) -> Reply<String> {
    read_text(sftp, &remote_path(directory, name)?).await
}

pub async fn read_shortcut_script(path: &str) -> Reply<String> {
    let metadata = tokio::fs::symlink_metadata(path)
        .await
        .map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_EDIT_BYTES as u64 {
        return Err("请选择不超过 1 MiB 的 UTF-8 文本文件".into());
    }
    let mut bytes = Vec::new();
    tokio::fs::File::open(path)
        .await
        .map_err(|error| error.to_string())?
        .take(MAX_EDIT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_EDIT_BYTES || bytes.contains(&0) {
        return Err("请选择不超过 1 MiB 的 UTF-8 文本文件".into());
    }
    String::from_utf8(bytes).map_err(|_| "脚本文件需要使用 UTF-8 编码".into())
}

pub async fn export_shortcut_script(
    app: tauri::AppHandle,
    name: &str,
    text: &str,
) -> Reply<bool> {
    use tauri_plugin_dialog::DialogExt;
    if text.len() > MAX_EDIT_BYTES {
        return Err("脚本文件不能超过 1 MiB".into());
    }
    let safe_name: String = name
        .trim()
        .chars()
        .map(|ch| match ch {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'..='\x1f' | '\x7f' => '-',
            other => other,
        })
        .collect();
    let file_name = if safe_name.trim_matches('.').is_empty() {
        "script.txt".to_string()
    } else {
        safe_name
    };
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(&file_name)
        .save_file(move |path| {
            let _ = send.send(path);
        });
    if let Some(path) = receive.await.map_err(|error| error.to_string())? {
        let path = path.into_path().map_err(|error| error.to_string())?;
        tokio::fs::write(path, text)
            .await
            .map_err(|error| error.to_string())?;
        return Ok(true);
    }
    Ok(false)
}

async fn shortcut_script_directory(
    remote: &crate::ssh::Remote,
    create: bool,
) -> Reply<Option<String>> {
    // Remote temporary files are private to the authenticated Unix user.
    let init = if create {
        "umask 077; mkdir -m 700 \"$d\" 2>/dev/null || :; "
    } else {
        "if test ! -e \"$d\" && test ! -L \"$d\"; then exit 0; fi; "
    };
    let command = format!(
        "sh -c 'uid=$(id -u) || exit 1; d=/tmp/kavro-scripts-$uid; {init}\
         test -d \"$d\" && test ! -L \"$d\" && \
         test \"$(stat -c %u:%a \"$d\" 2>/dev/null || stat -f %u:%Lp \"$d\")\" = \"$uid:700\" \
         && printf %s \"$d\"'"
    );
    let output = remote
        .exec(&command)
        .await
        .map_err(|error| format!("无法准备远端临时脚本目录 · {error}"))?;
    let directory = output.trim();
    if !create && directory.is_empty() {
        return Ok(None);
    }
    if !directory
        .strip_prefix("/tmp/kavro-scripts-")
        .is_some_and(|uid| !uid.is_empty() && uid.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return Err("无法确认远端临时脚本目录".into());
    }
    Ok(Some(directory.to_owned()))
}

pub async fn cleanup_shortcut_scripts(remote: &crate::ssh::Remote) -> Reply<()> {
    if let Some(directory) = shortcut_script_directory(remote, false).await? {
        expire_shortcut_scripts(remote.sftp().await?, &directory).await?;
    }
    Ok(())
}

const SCRIPT_CACHE_KEY_LENGTH: usize = 48;

fn shortcut_script_cache_entry(name: &str) -> bool {
    let cached = name
        .get(..SCRIPT_CACHE_KEY_LENGTH + 1)
        .and_then(|prefix| prefix.strip_suffix('-'))
        .is_some_and(|key| key.bytes().all(|byte| byte.is_ascii_hexdigit()));
    let previous = name
        .get(..37)
        .and_then(|prefix| prefix.strip_suffix('-'))
        .is_some_and(|prefix| uuid::Uuid::parse_str(prefix).is_ok());
    let incomplete = name
        .strip_prefix(".kavro-")
        .and_then(|name| name.strip_suffix(".part"))
        .is_some_and(|key| uuid::Uuid::parse_str(key).is_ok());
    cached || previous || incomplete
}

async fn expire_shortcut_scripts(sftp: &SftpSession, directory: &str) -> Reply<()> {
    let entries = sftp
        .read_dir(directory)
        .await
        .map_err(|error| error.to_string())?;
    let retention = Duration::from_secs(10 * 24 * 60 * 60);
    for entry in entries {
        let name = entry.file_name().to_string();
        let metadata = entry.metadata();
        if shortcut_script_cache_entry(&name)
            && metadata.is_regular()
            && metadata
                .modified()
                .is_ok_and(|time| time.elapsed().is_ok_and(|age| age >= retention))
        {
            let path = remote_path(directory, &name)?;
            if let Err(error) = sftp.remove_file(path).await {
                if !missing(&error) {
                    return Err(error.to_string());
                }
            }
        }
    }
    Ok(())
}

pub async fn stage_shortcut_script(
    remote: &crate::ssh::Remote,
    name: &str,
    text: &str,
) -> Reply<String> {
    if !valid_name(name) || name.len() > 200 || name.chars().any(char::is_control) {
        return Err("脚本文件名无效".into());
    }
    if text.trim().is_empty() || text.len() > MAX_EDIT_BYTES || text.contains('\0') {
        return Err("脚本须为不超过 1 MiB 的 UTF-8 文本".into());
    }
    let directory = shortcut_script_directory(remote, true)
        .await?
        .ok_or("无法准备远端临时脚本目录")?;
    let sftp = remote.sftp().await?;
    expire_shortcut_scripts(sftp, &directory)
        .await
        .map_err(|error| format!("无法清理过期的远端脚本 · {error}"))?;

    let content = text
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let digest = format!("{:x}", Sha256::digest(content.as_bytes()));
    let path = remote_path(
        &directory,
        &format!("{}-{name}", &digest[..SCRIPT_CACHE_KEY_LENGTH]),
    )?;
    let existing = remote_metadata(sftp, &path).await?;
    if let Some(metadata) = &existing {
        if !metadata.is_regular() {
            return Err("远端临时脚本路径不是普通文件".into());
        }
        if metadata.len() == content.len() as u64
            && read_text(sftp, &path)
                .await
                .is_ok_and(|current| current == content)
        {
            return Ok(path);
        }
    }

    let (temp, mut file) = remote_stage(sftp, &directory, Some(0o600)).await?;
    let result = async {
        file.write_all(content.as_bytes())
            .await
            .map_err(|error| error.to_string())?;
        file.shutdown().await.map_err(|error| error.to_string())?;
        if existing.is_some() {
            return replace_remote(sftp, &temp, &path).await;
        }
        if let Err(error) = sftp.rename(temp.as_str(), path.as_str()).await {
            // A second session can publish the same cache entry while this session is uploading.
            if let Ok(current) = read_text(sftp, &path).await {
                if current == content {
                    let _ = sftp.remove_file(temp.as_str()).await;
                    return Ok(());
                }
            }
            return Err(error.to_string());
        }
        Ok(())
    }
    .await;
    drop(file);
    if result.is_err() {
        let _ = sftp.remove_file(temp.as_str()).await;
    }
    result.map(|()| path)
}

async fn remote_stage(
    sftp: &SftpSession,
    dir: &str,
    permissions: Option<u32>,
) -> Reply<(String, russh_sftp::client::fs::File)> {
    let temp = remote_path(dir, &format!(".kavro-{}.part", uuid::Uuid::new_v4()))?;
    let mode = russh_sftp::protocol::FileAttributes {
        permissions: permissions.map(|mode| mode & 0o777),
        ..Default::default()
    };
    let file = sftp
        .open_with_flags_and_attributes(
            temp.as_str(),
            OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
            mode,
        )
        .await
        .map_err(|error| error.to_string())?;
    Ok((temp, file))
}

async fn replace_remote(sftp: &SftpSession, staged: &str, destination: &str) -> Reply<()> {
    if sftp
        .posix_rename(staged, destination)
        .await
        .map_err(|error| error.to_string())?
    {
        return Ok(());
    }
    let Some(existing) = remote_metadata(sftp, destination).await? else {
        return sftp
            .rename(staged, destination)
            .await
            .map_err(|error| error.to_string());
    };
    if !existing.is_regular() {
        return Err("远端目标不是普通文件".into());
    }
    let (directory, _) = destination.rsplit_once('/').ok_or("无效的远端路径")?;
    let backup = remote_path(
        if directory.is_empty() { "/" } else { directory },
        &format!(".kavro-{}.backup", uuid::Uuid::new_v4()),
    )?;
    sftp.rename(destination, &backup)
        .await
        .map_err(|error| error.to_string())?;
    if let Err(error) = sftp.rename(staged, destination).await {
        if remote_metadata(sftp, destination)
            .await
            .is_ok_and(|entry| entry.is_none())
            && sftp.rename(&backup, destination).await.is_ok()
        {
            return Err(error.to_string());
        }
        return Err(format!("替换失败，原文件保存在 {backup} · {error}"));
    }
    let _ = sftp.remove_file(&backup).await;
    Ok(())
}

pub async fn save_remote_text(
    sftp: &SftpSession,
    fingerprint: &str,
    directory: &str,
    name: &str,
    previous: &str,
    text: &str,
) -> Reply<()> {
    if text.len() > MAX_EDIT_BYTES || text.contains('\0') {
        return Err("在线编辑仅支持不超过 1 MiB 的 UTF-8 文本".into());
    }
    let path = remote_path(directory, name)?;
    let permissions = remote_metadata(sftp, &path)
        .await?
        .and_then(|metadata| metadata.permissions);
    let (temp, mut file) = remote_stage(sftp, directory, permissions).await?;
    let result = async {
        file.write_all(text.as_bytes())
            .await
            .map_err(|error| error.to_string())?;
        file.shutdown().await.map_err(|error| error.to_string())?;
        // Shared with uploads to the same file across app windows and SSH sessions.
        let _commit = lock_remote_commit(sftp, fingerprint, directory, name).await?;
        if read_text(sftp, &path).await? != previous {
            return Err("远端文件已修改，请重新打开后再保存。".into());
        }
        replace_remote(sftp, &temp, &path).await
    }
    .await;
    drop(file);
    if result.is_err() {
        let _ = sftp.remove_file(temp.as_str()).await;
    }
    result
}

const MAX_TRANSFER_DEPTH: usize = 64;

async fn transfer_source_is_directory(
    sftp: Option<&SftpSession>,
    directory: &str,
    name: &str,
) -> Reply<bool> {
    if !valid_name(name) {
        return Err("无效的文件名".into());
    }
    if let Some(sftp) = sftp {
        let path = remote_path(directory, name)?;
        let metadata = remote_metadata(sftp, &path)
            .await?
            .ok_or("远端项目已移除")?;
        if metadata.is_dir() || metadata.is_regular() {
            return Ok(metadata.is_dir());
        }
    } else {
        let metadata = tokio::fs::symlink_metadata(local_path(directory).join(name))
            .await
            .map_err(|error| format!("无法读取「{name}」 · {error}"))?;
        if metadata.is_dir() || metadata.is_file() {
            return Ok(metadata.is_dir());
        }
    }
    Err(format!("「{name}」不是普通文件或文件夹"))
}

async fn transfer_source_directory(
    sftp: Option<&SftpSession>,
    directory: &str,
    name: &str,
) -> Reply<Directory> {
    if let Some(sftp) = sftp {
        list_remote(sftp, &remote_path(directory, name)?).await
    } else {
        list_local(&local_path(directory).join(name).to_string_lossy()).await
    }
}

#[derive(Deserialize)]
pub struct TransferSource {
    directory: String,
    name: String,
}

pub async fn folder_sizes(
    sftp: Option<&SftpSession>,
    sources: Vec<TransferSource>,
) -> Reply<Vec<(usize, u64)>> {
    let mut counts = Vec::with_capacity(sources.len());
    for TransferSource { directory, name } in sources {
        if !transfer_source_is_directory(sftp, &directory, &name).await? {
            return Err("请选择目录".into());
        }
        let mut total = 0u64;
        let mut count = 0;
        let mut pending = vec![(directory, name, 0)];
        while let Some((directory, name, depth)) = pending.pop() {
            if depth > MAX_TRANSFER_DEPTH {
                return Err("文件夹层级超过 64 层".into());
            }
            let listing = transfer_source_directory(sftp, &directory, &name).await?;
            for entry in listing.entries {
                if depth == MAX_TRANSFER_DEPTH || !valid_name(&entry.name) {
                    return Err(format!(
                        "无法传输「{}」 · 文件夹层级过深或文件名无效",
                        entry.name
                    ));
                }
                if entry.dir {
                    pending.push((listing.path.clone(), entry.name, depth + 1));
                } else {
                    total = total
                        .checked_add(entry.bytes.ok_or("文件大小未知")?)
                        .ok_or("目录过大")?;
                    count += 1;
                }
            }
        }
        counts.push((count, total));
    }
    Ok(counts)
}

async fn prepare_transfer_directory(
    sftp: Option<&SftpSession>,
    directory: &str,
    name: &str,
    merge: bool,
) -> Reply<()> {
    // Try creation first so a concurrent transfer also gets a conflict.
    let Err(create_error) = change(
        sftp,
        directory,
        Change::Create {
            name: name.to_owned(),
        },
    )
    .await
    else {
        return Ok(());
    };
    let existing = if let Some(sftp) = sftp {
        remote_metadata(sftp, &remote_path(directory, name)?)
            .await?
            .map(|metadata| metadata.is_dir())
    } else {
        match tokio::fs::symlink_metadata(local_path(directory).join(name)).await {
            Ok(metadata) => Some(metadata.is_dir()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        }
    };
    match existing {
        Some(true) if merge => Ok(()),
        Some(true) => Err(DIRECTORY_COLLISION.into()),
        Some(false) => Err(format!("目标「{name}」不是普通文件夹")),
        None => Err(create_error),
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TransferFailure {
    local_dir: String,
    remote_dir: String,
    name: String,
    error: String,
}
pub type TransferReport = (usize, Vec<TransferFailure>);

pub async fn transfer(
    sftp: &SftpSession,
    fingerprint: &str,
    local_dir: &str,
    remote_dir: &str,
    name: &str,
    upload: bool,
    overwrite: bool,
    progress: Channel<Progress>,
    flow: Flow,
    cancel: &CancellationToken,
) -> Reply<TransferReport> {
    let mut failures = Vec::new();
    let progress = TransferProgress::new(flow, progress);
    let remote_source = (!upload).then_some(sftp);
    let source_dir = if upload { local_dir } else { remote_dir };
    if !transfer_source_is_directory(remote_source, source_dir, name).await? {
        transfer_regular(
            sftp,
            fingerprint,
            local_dir,
            remote_dir,
            name,
            upload,
            overwrite,
            &progress,
            cancel,
        )
        .await?;
        progress.complete_file();
        return Ok((progress.completed_files.load(Ordering::Relaxed), failures));
    }

    if upload {
        let root_local = local_path(local_dir).join(name);
        let (total_files, total_bytes) =
            crate::files_scan::scan_local_directory(&root_local, cancel).await;
        if cancel.is_cancelled() {
            return Err("传输已取消".into());
        }
        if total_files > 0 {
            progress.set_totals(total_files, total_bytes);
        }
    }

    let mut queue = vec![(
        local_dir.to_owned(),
        remote_dir.to_owned(),
        name.to_owned(),
        name.to_owned(),
        0,
    )];
    while let Some((local, remote, name, rel_prefix, depth)) = queue.pop() {
        if depth > MAX_TRANSFER_DEPTH {
            return Err("文件夹层级超过 64 层".into());
        }
        let next_local = local_path(&local)
            .join(&name)
            .to_string_lossy()
            .into_owned();
        let next_remote = remote_path(&remote, &name)?;
        let entries = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("传输已取消".into()),
            result = async {
                let source = if upload { &local } else { &remote };
                let entries = transfer_source_directory(remote_source, source, &name).await?;
                let target = if upload { &remote } else { &local };
                prepare_transfer_directory(upload.then_some(sftp), target, &name, overwrite).await?;
                Ok::<_, String>(entries.entries)
            } => match result {
                Ok(entries) => entries,
                Err(error) if depth == 0 => return Err(error),
                Err(error) => {
                    failures.push(TransferFailure {local_dir:local.clone(), remote_dir:remote.clone(), name:name.clone(), error});
                    continue;
                }
            }
        };
        if depth == MAX_TRANSFER_DEPTH && !entries.is_empty() {
            return Err("文件夹层级超过 64 层".into());
        }
        let (directories, regular): (Vec<_>, Vec<_>) =
            entries.into_iter().partition(|entry| entry.dir);
        queue.extend(directories.into_iter().rev().map(|entry| {
            let child_rel = format!("{}/{}", rel_prefix, entry.name);
            (
                next_local.clone(),
                next_remote.clone(),
                entry.name,
                child_rel,
                depth + 1,
            )
        }));

        if cancel.is_cancelled() {
            return Err("传输已取消".into());
        }
        let local = next_local.as_str();
        let remote = next_remote.as_str();
        let prefix = rel_prefix.as_str();
        let progress = &progress;
        let transfer_cancel = cancel;
        let concurrency =
            file_policy::transfer_lanes(upload, regular.iter().map(|entry| entry.bytes));
        let mut files = stream::iter(regular)
            .map(|entry| async move {
                let rel = format!("{}/{}", prefix, entry.name);
                progress.start_file(&rel);
                let result = transfer_regular(
                    sftp,
                    fingerprint,
                    local,
                    remote,
                    &entry.name,
                    upload,
                    overwrite,
                    progress,
                    transfer_cancel,
                )
                .await;
                progress.finish_file(&rel, result.is_ok());
                (entry.name, result)
            })
            .buffer_unordered(concurrency);
        while let Some((name, result)) = files.next().await {
            if cancel.is_cancelled() {
                return Err("传输已取消".into());
            }
            if let Err(error) = result {
                failures.push(TransferFailure {
                    local_dir: local.into(),
                    remote_dir: remote.into(),
                    name,
                    error,
                });
            }
        }
    }
    progress.flush();
    Ok((progress.completed_files.load(Ordering::Relaxed), failures))
}

async fn copy_cancellable(
    offset: u64,
    reader: &mut (impl AsyncRead + Unpin),
    writer: &mut (impl AsyncWrite + Unpin),
    total: u64,
    progress: &TransferProgress,
    cancel: &CancellationToken,
) -> Reply<()> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("传输已取消".into()),
        result = copy(offset, reader, writer, total, progress) => result.map_err(|error| error.to_string()),
    }
}

pub async fn upload_batch(
    sftp: &SftpSession,
    fingerprint: &str,
    local: &str,
    remote: &str,
    names: Vec<String>,
    events: Channel<Progress>,
    states: Option<Channel<(usize, String)>>,
    flow: Flow,
    cancel: &CancellationToken,
) -> Reply<Vec<Option<String>>> {
    if names.is_empty()
        || names.iter().collect::<std::collections::HashSet<_>>().len() != names.len()
    {
        return Err("无效的上传批次".into());
    }
    let progress = TransferProgress::new(flow, events);
    let states = states.as_ref();
    let tracker = &progress;
    let mut results = vec![None; names.len()];
    let large = tokio::sync::Semaphore::new(4);
    let large = &large;
    let sizes = stream::iter(names.iter().take(32).cloned())
        .map(|name| async move {
            if !valid_name(&name) || cancel.is_cancelled() {
                return None;
            }
            tokio::fs::symlink_metadata(local_path(local).join(name))
                .await
                .ok()
                .map(|m| m.len())
        })
        .buffer_unordered(12)
        .collect::<Vec<_>>()
        .await;
    let lanes = file_policy::transfer_lanes(true, sizes.into_iter());
    let mut jobs = stream::iter(names.into_iter().enumerate())
        .map(|(index, name)| async move {
            if !valid_name(&name) {
                if let Some(channel) = states {
                    let _ = channel.send((index, "失败".into()));
                }
                return (index, Some("无效的文件名".into()));
            }
            if cancel.is_cancelled() {
                return (index, Some("传输已取消".into()));
            }
            let _permit = if lanes > 4
                && !tokio::fs::symlink_metadata(local_path(local).join(&name))
                    .await
                    .is_ok_and(|m| m.len() < 512 * 1024)
            {
                tokio::select! {
                    _ = cancel.cancelled()=>return (index,Some("传输已取消".into())),
                    permit=large.acquire()=>Some(permit.expect("private semaphore")),
                }
            } else {
                None
            };
            if let Some(channel) = states {
                let _ = channel.send((index, "传输中".into()));
            }
            let result = match transfer_regular(
                sftp,
                fingerprint,
                local,
                remote,
                &name,
                true,
                false,
                tracker,
                cancel,
            )
            .await
            {
                Err(_)
                    if tokio::fs::symlink_metadata(local_path(local).join(&name))
                        .await
                        .is_ok_and(|m| m.is_dir()) =>
                {
                    Err("KAVRO_DIRECTORY".into())
                }
                other => other,
            };
            let status = match result.as_ref().err().map(String::as_str) {
                None => "已完成",
                Some(COLLISION) => "待确认",
                Some("KAVRO_DIRECTORY") => "等待",
                _ => "失败",
            };
            if let Some(channel) = states {
                let _ = channel.send((index, status.into()));
            }
            if result.is_ok() {
                tracker.complete_file();
            }
            (index, result.err())
        })
        .buffer_unordered(lanes);
    while let Some((index, error)) = jobs.next().await {
        results[index] = error;
    }
    Ok(results)
}

async fn transfer_regular(
    sftp: &SftpSession,
    fingerprint: &str,
    local_dir: &str,
    remote_dir: &str,
    name: &str,
    upload: bool,
    overwrite: bool,
    progress: &TransferProgress,
    cancel: &CancellationToken,
) -> Reply<()> {
    if cancel.is_cancelled() {
        return Err("传输已取消".into());
    }
    tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("传输已取消".into()),
        _ = progress.flow.acquire(0) => {}
    }
    let remote = remote_path(remote_dir, name)?;
    let local = local_path(local_dir).join(name);
    use tokio::io::AsyncSeekExt;
    let key = format!(
        "{:x}",
        Sha256::digest(format!("{fingerprint:?}:{upload}:{local:?}:{remote:?}"))
    );
    if upload {
        let metadata = tokio::fs::symlink_metadata(&local)
            .await
            .map_err(|error| error.to_string())?;
        if !metadata.is_file() {
            return Err("请选择本地普通文件".into());
        }
        let existing = remote_metadata(sftp, &remote).await?;
        if let Some(metadata) = &existing {
            if !metadata.is_regular() {
                return Err("远端目标不是普通文件".into());
            }
            if !overwrite {
                return Err(COLLISION.into());
            }
        }
        let mut source = tokio::fs::File::open(&local)
            .await
            .map_err(|error| error.to_string())?;
        let guard = lease(&key, metadata.len());
        let mut hashed = false;
        let mut resume = None;
        if let Some(part) = guard.as_ref().and_then(|_| saved_part(&key)) {
            let path = remote_path(remote_dir, &part)?;
            if let Some(stat) = remote_metadata(sftp, &path)
                .await?
                .filter(|m| m.is_regular())
            {
                let mut file = sftp
                    .open_with_flags(path.as_str(), OpenFlags::READ | OpenFlags::WRITE)
                    .await
                    .map_err(|e| e.to_string())?;
                let matches = tokio::select! {
                    _ = cancel.cancelled() => return Err("传输已取消".into()),
                    ok = resume::matches(&progress.flow, &path, &mut source, &mut file, stat.len(), metadata.len()) => ok.map_err(|e| e.to_string())?,
                };
                if matches != resume::Check::Mismatch {
                    hashed = matches == resume::Check::Hashed;
                    resume = Some((path, file, stat.len()));
                } else {
                    source.rewind().await.map_err(|e| e.to_string())?;
                    drop(file);
                    sftp.remove_file(path.as_str())
                        .await
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        let (temp, mut target, offset) = if let Some(pair) = resume {
            pair
        } else {
            let (path, file) =
                remote_stage(sftp, remote_dir, existing.and_then(|m| m.permissions)).await?;
            (path, file, 0)
        };
        let tracked =
            guard.is_some() && crate::storage::checkpoint(&key, temp.rsplit('/').next()).is_some();
        let result = async {
            copy_cancellable(
                offset,
                &mut source,
                &mut target,
                metadata.len(),
                progress,
                cancel,
            )
            .await?;
            if hashed {
                resume::verify_result(&progress.flow, &temp, &mut source, metadata.len(), cancel)
                    .await?;
            }
            let _commit = tokio::select! {
                biased;
                _ = cancel.cancelled() => return Err("传输已取消".into()),
                lock = lock_remote_commit(sftp, fingerprint, remote_dir, name) => lock?,
            };
            if overwrite {
                if let Some(entry) = remote_metadata(sftp, &remote).await? {
                    if !entry.is_regular() {
                        return Err("远端目标不是普通文件".into());
                    }
                    sftp.set_metadata(
                        temp.as_str(),
                        russh_sftp::protocol::FileAttributes {
                            permissions: Some(entry.permissions.unwrap_or(0o600) & 0o777),
                            ..Default::default()
                        },
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                }
                replace_remote(sftp, &temp, &remote).await
            } else {
                match sftp.rename(temp.as_str(), remote.as_str()).await {
                    Ok(()) => Ok(()),
                    Err(error) => {
                        if remote_metadata(sftp, &remote)
                            .await?
                            .is_some_and(|metadata| metadata.is_regular())
                        {
                            Err(COLLISION.into())
                        } else {
                            Err(error.to_string())
                        }
                    }
                }
            }
        }
        .await;
        drop(target);
        if result.is_ok() && tracked {
            crate::storage::checkpoint(&key, Some(""));
        }
        if result.is_err() && !tracked {
            let _ = sftp.remove_file(temp.as_str()).await;
        }
        result
    } else {
        let metadata = sftp
            .symlink_metadata(remote.as_str())
            .await
            .map_err(|error| error.to_string())?;
        if !metadata.is_regular() {
            return Err("请选择远端普通文件".into());
        }
        let existing = match tokio::fs::symlink_metadata(&local).await {
            Ok(metadata) if !metadata.is_file() => return Err("本地目标不是普通文件".into()),
            Ok(_) if !overwrite => return Err(COLLISION.into()),
            Ok(metadata) => Some(metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        let temp = tempfile::Builder::new()
            .prefix(".kavro-")
            .suffix(".part")
            .tempfile_in(local_path(local_dir))
            .map_err(|error| error.to_string())?;
        if let Some(existing) = existing {
            temp.as_file()
                .set_permissions(existing.permissions())
                .map_err(|error| error.to_string())?;
        }
        let mut target =
            tokio::fs::File::from_std(temp.reopen().map_err(|error| error.to_string())?);
        let mut source = sftp
            .open(remote.as_str())
            .await
            .map_err(|error| error.to_string())?;
        let guard = lease(&key, metadata.len());
        let mut offset = 0;
        let mut hashed = false;
        let mut previous = None;
        if let Some(part) = guard.as_ref().and_then(|_| saved_part(&key)) {
            let path = local_path(local_dir).join(part);
            if let Ok(stat) = tokio::fs::symlink_metadata(&path).await {
                if stat.is_file() && stat.len() <= metadata.len() {
                    let mut old = tokio::fs::File::open(&path)
                        .await
                        .map_err(|e| e.to_string())?;
                    let matches = tokio::select! {
                        _ = cancel.cancelled() => return Err("传输已取消".into()),
                        ok = resume::matches(&progress.flow, &remote, &mut old, &mut source, stat.len(), metadata.len()) => ok.map_err(|e| e.to_string())?,
                    };
                    if matches != resume::Check::Mismatch {
                        hashed = matches == resume::Check::Hashed;
                        old.rewind().await.map_err(|e| e.to_string())?;
                        offset = tokio::select! {
                            _ = cancel.cancelled() => return Err("传输已取消".into()),
                            result = async { tokio::io::copy(&mut old.take(stat.len()), &mut target).await } => result.map_err(|e|e.to_string())?,
                        };
                        if offset != stat.len() {
                            return Err("断点文件已变化".into());
                        }
                    } else {
                        source.rewind().await.map_err(|e| e.to_string())?;
                    }
                    previous = Some(path);
                }
            }
        }
        let tracked = guard.is_some()
            && crate::storage::checkpoint(&key, temp.path().file_name().and_then(|s| s.to_str()))
                .is_some();
        if tracked {
            if let Some(old) = previous {
                let _ = tokio::fs::remove_file(old).await;
            }
        }
        if let Err(error) = copy_cancellable(
            offset,
            &mut source,
            &mut target,
            metadata.len(),
            progress,
            cancel,
        )
        .await
        {
            drop(target);
            if tracked {
                let _ = temp.keep();
            }
            return Err(error);
        }
        if hashed {
            if let Err(error) =
                resume::verify_result(&progress.flow, &remote, &mut target, metadata.len(), cancel)
                    .await
            {
                drop(target);
                if tracked {
                    let _ = temp.keep();
                }
                return Err(error);
            }
        }
        drop(target);
        if cancel.is_cancelled() {
            if tracked {
                let _ = temp.keep();
            }
            return Err("传输已取消".into());
        }
        let persisted = if overwrite {
            temp.persist(&local)
        } else {
            temp.persist_noclobber(&local)
        };
        if tracked && persisted.is_ok() {
            crate::storage::checkpoint(&key, Some(""));
        }
        persisted.map(|_| ()).map_err(|error| {
            if tracked {
                let _ = error.file.keep();
            }
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                COLLISION.into()
            } else {
                error.error.to_string()
            }
        })
    }
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn flow_waits_and_resumes() {
        use tokio::time::{timeout, Duration};
        let flow = super::Flow::default();
        flow.configure(true, 0);
        assert!(timeout(Duration::from_millis(25), flow.acquire(64))
            .await
            .is_err());
        let cancel = super::CancellationToken::new();
        cancel.cancel();
        tokio::select! {
            _ = cancel.cancelled() => (),
            _ = flow.acquire(64) => panic!("paused"),
        }
        flow.configure(false, 1024);
        flow.acquire(1024).await;
        let second = flow.clone();
        assert!(timeout(Duration::from_millis(25), second.acquire(1))
            .await
            .is_err());
        flow.configure(false, 0);
        timeout(Duration::from_millis(200), second.acquire(1))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn transfer_retry_requires_explicit_directory_merge() {
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().to_str().unwrap();
        let name = "partial";
        super::prepare_transfer_directory(None, directory, name, false)
            .await
            .unwrap();
        let kept = root.path().join(name).join("keep.txt");
        tokio::fs::write(&kept, "keep").await.unwrap();
        assert_eq!(
            super::prepare_transfer_directory(None, directory, name, false)
                .await
                .unwrap_err(),
            super::DIRECTORY_COLLISION
        );
        super::prepare_transfer_directory(None, directory, name, true)
            .await
            .unwrap();
        assert_eq!(tokio::fs::read_to_string(kept).await.unwrap(), "keep");
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    #[ignore = "requires an installed OpenSSH sftp-server fixture"]
    async fn batch_fixture() {
        use std::os::fd::OwnedFd;
        use std::os::unix::net::UnixStream;
        use std::process::{Command, Stdio};
        let local = tempfile::tempdir().unwrap();
        let remote = tempfile::tempdir().unwrap();
        let dir = remote.path().to_str().unwrap();
        let (client, server) = UnixStream::pair().unwrap();
        let mut process = Command::new("/usr/lib/openssh/sftp-server")
            .stdin(Stdio::from(OwnedFd::from(server.try_clone().unwrap())))
            .stdout(Stdio::from(OwnedFd::from(server)))
            .spawn()
            .unwrap();
        client.set_nonblocking(true).unwrap();
        let sftp = super::SftpSession::new(tokio::net::UnixStream::from_std(client).unwrap())
            .await
            .unwrap();
        use sha2::Digest;
        let db = tempfile::tempdir().unwrap();
        crate::storage::init(db.path().to_owned());
        for upload in [true, false] {
            let data = vec![42u8; 1048576];
            let name = if upload { "up" } else { "down" };
            let l = local.path().join(name);
            let r = remote.path().join(name);
            let (src, dst) = if upload { (&l, &r) } else { (&r, &l) };
            std::fs::write(src, &data).unwrap();
            let part = ".kavro-test.part";
            std::fs::write(dst.with_file_name(part), &data[..524288]).unwrap();
            let key = format!(
                "{:x}",
                sha2::Sha256::digest(format!("{:?}:{upload}:{l:?}:{r:?}", "fixture"))
            );
            crate::storage::checkpoint(&key, Some(part)).unwrap();
            let first = std::sync::Arc::new(std::sync::OnceLock::new());
            let seen = first.clone();
            let events = super::Channel::new(move |body| {
                if let tauri::ipc::InvokeResponseBody::Json(value) = body {
                    seen.get_or_init(|| {
                        serde_json::from_str::<serde_json::Value>(&value).unwrap()["copied"]
                            .as_u64()
                            .unwrap()
                    });
                }
                Ok(())
            });
            super::transfer(
                &sftp,
                "fixture",
                local.path().to_str().unwrap(),
                dir,
                name,
                upload,
                false,
                events,
                super::Flow::default(),
                &super::CancellationToken::new(),
            )
            .await
            .unwrap();
            assert_eq!(first.get(), Some(&524288));
            assert!(std::fs::read(dst).unwrap() == data);
            assert!(crate::storage::checkpoint(&key, None).is_none());
            std::fs::remove_file(r).unwrap();
        }
        let names: Vec<_> = (0..10000).map(|i| format!("sample-{i}")).collect();
        for name in &names[..1000] {
            std::fs::write(local.path().join(name), name).unwrap();
        }
        let cancel = super::CancellationToken::new();
        let start = std::time::Instant::now();
        let log = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let recorded = log.clone();
        let states = super::Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(value) = body {
                recorded
                    .lock()
                    .unwrap()
                    .push(serde_json::from_str::<(usize, String)>(&value).unwrap());
            }
            Ok(())
        });
        let six = super::upload_batch(
            &sftp,
            "fixture",
            local.path().to_str().unwrap(),
            dir,
            names[..6].to_vec(),
            super::Channel::new(|_| Ok(())),
            Some(states),
            super::Flow::default(),
            &cancel,
        )
        .await
        .unwrap();
        assert_eq!(six, vec![None; 6]);
        {
            let events = log.lock().unwrap();
            assert_eq!(events.len(), 12);
            assert!(events[..6].iter().all(|(_, s)| s == "传输中"));
            for i in 0..6 {
                assert!(events.contains(&(i, "已完成".to_owned())));
            }
        }
        {
            let chunk = &names[6..1000];
            let results = super::upload_batch(
                &sftp,
                "fixture",
                local.path().to_str().unwrap(),
                dir,
                chunk.to_vec(),
                super::Channel::new(|_| Ok(())),
                None,
                super::Flow::default(),
                &cancel,
            )
            .await
            .unwrap();
            assert!(results.iter().all(Option::is_none), "{results:?}");
        }
        eprintln!("1000 uploads {:?}", start.elapsed());
        for name in &names[..1000] {
            assert_eq!(
                &std::fs::read_to_string(remote.path().join(name)).unwrap(),
                name
            );
        }
        std::fs::write(local.path().join(&names[0]), "new").unwrap();
        let collision = super::upload_batch(
            &sftp,
            "fixture",
            local.path().to_str().unwrap(),
            dir,
            names[..1].to_vec(),
            super::Channel::new(|_| Ok(())),
            None,
            super::Flow::default(),
            &cancel,
        )
        .await
        .unwrap();
        assert_eq!(collision[0].as_deref(), Some(super::COLLISION));
        assert_eq!(
            std::fs::read_to_string(remote.path().join(&names[0])).unwrap(),
            names[0]
        );
        cancel.cancel();
        let stopped = super::upload_batch(
            &sftp,
            "fixture",
            local.path().to_str().unwrap(),
            dir,
            names[..2].to_vec(),
            super::Channel::new(|_| Ok(())),
            None,
            super::Flow::default(),
            &cancel,
        )
        .await
        .unwrap();
        assert!(stopped
            .iter()
            .all(|err| err.as_deref() == Some("传输已取消")));
        for name in &names[1000..] {
            std::fs::write(remote.path().join(name), name).unwrap();
        }
        let items = names
            .into_iter()
            .map(|name| super::DeleteItem {
                name,
                recursive: false,
            })
            .collect();
        let start = std::time::Instant::now();
        let errors =
            super::delete_files(Some(&sftp), dir, items, super::Channel::new(|_| Ok(()))).await;
        eprintln!("10000 deletions {:?}", start.elapsed());
        assert!(errors.iter().all(Option::is_none));
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 0);
        let cancel = super::CancellationToken::new();
        let from = local.path().join("partial");
        let to = remote.path().join("partial");
        std::fs::create_dir(&from).unwrap();
        std::fs::create_dir(&to).unwrap();
        std::fs::create_dir(to.join("blocked")).unwrap();
        for name in ["good", "blocked", "other"] {
            std::fs::write(from.join(name), name).unwrap();
        }
        let (completed, failed) = super::transfer(
            &sftp,
            "fixture",
            local.path().to_str().unwrap(),
            dir,
            "partial",
            true,
            true,
            super::Channel::new(|_| Ok(())),
            super::Flow::default(),
            &cancel,
        )
        .await
        .unwrap();
        assert_eq!(completed, 2);
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].name, "blocked");
        assert_eq!(std::fs::read_to_string(to.join("other")).unwrap(), "other");
        std::os::unix::fs::symlink(&to, remote.path().join("link")).unwrap();
        super::delete_remote(
            &sftp,
            remote
                .path()
                .join("link")
                .to_str()
                .unwrap()
                .to_owned()
                .into(),
            false,
            1,
        )
        .await
        .unwrap();
        assert!(to.join("good").exists());
        sftp.close().await.unwrap();
        drop(sftp);
        let _ = process.kill();
        let _ = process.wait();
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    #[ignore = "requires an installed OpenSSH sftp-server fixture"]
    async fn concurrent_remote_editors_reject_a_stale_baseline() {
        use std::os::fd::OwnedFd;
        use std::os::unix::net::UnixStream;
        use std::process::{Command, Stdio};

        let root = tempfile::tempdir().unwrap();
        let directory = root.path().to_str().unwrap();
        let path = root.path().join("edit.txt");
        std::fs::write(&path, "before").unwrap();
        let (client, server) = UnixStream::pair().unwrap();
        let mut process = Command::new("/usr/lib/openssh/sftp-server")
            .stdin(Stdio::from(OwnedFd::from(server.try_clone().unwrap())))
            .stdout(Stdio::from(OwnedFd::from(server)))
            .spawn()
            .unwrap();
        client.set_nonblocking(true).unwrap();
        let sftp = super::SftpSession::new(tokio::net::UnixStream::from_std(client).unwrap())
            .await
            .unwrap();
        let (a, b) = tokio::join!(
            super::save_remote_text(&sftp, "fixture", directory, "edit.txt", "before", "first"),
            super::save_remote_text(&sftp, "fixture", directory, "edit.txt", "before", "second"),
        );
        sftp.close().await.unwrap();
        drop(sftp);
        let _ = process.kill();
        let _ = process.wait();
        assert_ne!(a.is_ok(), b.is_ok(), "{a:?}, {b:?}");
        let saved = std::fs::read_to_string(path).unwrap();
        assert_eq!(saved, if a.is_ok() { "first" } else { "second" });
        assert!([a, b].iter().any(|result| result
            .as_ref()
            .is_err_and(|error| error.contains("远端文件已修改"))));
    }

    #[tokio::test]
    async fn create_and_move_without_replacing_local_files() {
        let folder = tempfile::tempdir().unwrap();
        let destination = folder.path().join("subfolder");
        tokio::fs::create_dir(&destination).await.unwrap();
        let source_path = folder.path().to_str().unwrap();
        let destination_path = destination.to_str().unwrap();
        let name = "sample.txt";
        super::change(
            None,
            source_path,
            super::Change::CreateFile { name: name.into() },
        )
        .await
        .unwrap();
        assert!(super::change(
            None,
            source_path,
            super::Change::CreateFile { name: name.into() }
        )
        .await
        .is_err());
        tokio::fs::write(destination.join(name), "existing")
            .await
            .unwrap();
        assert!(super::move_file(None, source_path, destination_path, name)
            .await
            .is_err());
        assert_eq!(
            tokio::fs::read_to_string(destination.join(name))
                .await
                .unwrap(),
            "existing"
        );
        tokio::fs::remove_file(destination.join(name))
            .await
            .unwrap();
        super::move_file(None, source_path, destination_path, name)
            .await
            .unwrap();
        assert!(destination.join(name).exists());
        assert!(!folder.path().join(name).exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn changes_nested_permissions_without_replacing_special_bits() {
        use std::os::unix::fs::PermissionsExt;

        let folder = tempfile::tempdir().unwrap();
        let subfolder = folder.path().join("subfolder");
        tokio::fs::create_dir(&subfolder).await.unwrap();
        tokio::fs::set_permissions(&subfolder, std::fs::Permissions::from_mode(0o2700))
            .await
            .unwrap();
        tokio::fs::write(subfolder.join("file.txt"), "sample")
            .await
            .unwrap();
        super::change_file_mode(
            None,
            folder.path().to_str().unwrap(),
            "subfolder",
            0o750,
            true,
        )
        .await
        .unwrap();
        assert_eq!(
            super::file_mode(None, folder.path().to_str().unwrap(), "subfolder")
                .await
                .unwrap()
                .mode,
            0o2750
        );
        assert_eq!(
            super::file_mode(None, subfolder.to_str().unwrap(), "file.txt")
                .await
                .unwrap()
                .mode,
            0o750
        );
    }

    #[test]
    fn transfer_accepts_only_single_names() {
        assert!(super::valid_name("设置.toml"));
        for name in ["", "..", "../config", "/etc/passwd", "a\\b"] {
            assert!(!super::valid_name(name));
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod perf {
    use super::*;
    use std::{
        os::{fd::OwnedFd, unix::net::UnixStream},
        process::{Command, Stdio},
        time::Instant,
    };
    async fn fixture() -> (SftpSession, std::process::Child) {
        let (client, server) = UnixStream::pair().unwrap();
        let mut cmd = if std::env::var_os("KAVRO_ISOLATED_HOSTS").is_some() {
            let mut isolated = Command::new("unshare");
            isolated.args(["--uts", "--net", "/usr/lib/openssh/sftp-server"]);
            isolated
        } else {
            Command::new("/usr/lib/openssh/sftp-server")
        };
        let process = cmd
            .stdin(Stdio::from(OwnedFd::from(server.try_clone().unwrap())))
            .stdout(Stdio::from(OwnedFd::from(server)))
            .spawn()
            .unwrap();
        client.set_nonblocking(true).unwrap();
        (
            SftpSession::new(tokio::net::UnixStream::from_std(client).unwrap())
                .await
                .unwrap(),
            process,
        )
    }
    #[tokio::test]
    #[ignore = "manual benchmark"]
    async fn roadmap_perf() {
        let (s, mut p) = fixture().await;
        let (b, mut q) = fixture().await;
        let peer = tempfile::tempdir().unwrap();
        if std::env::var_os("KAVRO_ISOLATED_HOSTS").is_some() {
            for ns in ["uts", "net"] {
                assert_ne!(
                    std::fs::read_link(format!("/proc/{}/ns/{ns}", p.id())).unwrap(),
                    std::fs::read_link(format!("/proc/{}/ns/{ns}", q.id())).unwrap()
                );
            }
        }
        let l = tempfile::tempdir().unwrap();
        let r = tempfile::tempdir().unwrap();
        let d = r.path().to_str().unwrap();
        let src = l.path().to_str().unwrap();
        let cancel = CancellationToken::new();
        let names: Vec<_> = (0..10000).map(|i| format!("f{i}")).collect();
        for n in &names[..1000] {
            std::fs::write(l.path().join(n), [1u8; 1024]).unwrap();
        }
        let t = Instant::now();
        for chunk in names[..1000].chunks(128) {
            assert!(upload_batch(
                &s,
                "test",
                src,
                d,
                chunk.to_vec(),
                Channel::new(|_| Ok(())),
                None,
                Flow::default(),
                &cancel
            )
            .await
            .unwrap()
            .iter()
            .all(Option::is_none));
        }
        eprintln!("upload {:?}", t.elapsed());
        for n in &names[1000..] {
            std::fs::write(r.path().join(n), []).unwrap();
        }
        let t = Instant::now();
        assert_eq!(list_remote(&s, d).await.unwrap().entries.len(), 10000);
        eprintln!("listing {:?}", t.elapsed());
        let items = names
            .into_iter()
            .map(|name| DeleteItem {
                name,
                recursive: false,
            })
            .collect();
        let t = Instant::now();
        assert!(delete_files(Some(&s), d, items, Channel::new(|_| Ok(())))
            .await
            .iter()
            .all(Option::is_none));
        eprintln!("delete {:?}", t.elapsed());
        std::fs::File::create(l.path().join("large"))
            .unwrap()
            .set_len(1 << 30)
            .unwrap();
        let t = Instant::now();
        let upload = transfer(
            &s,
            "test",
            src,
            d,
            "large",
            true,
            false,
            Channel::new(|_| Ok(())),
            Flow::default(),
            &cancel,
        );
        let probe = async {
            let mut worst = std::time::Duration::ZERO;
            for _ in 0..100 {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                let start = Instant::now();
                list_remote(&b, peer.path().to_str().unwrap())
                    .await
                    .unwrap();
                worst = worst.max(start.elapsed());
            }
            worst
        };
        let (result, worst) = tokio::join!(upload, probe);
        result.unwrap();
        eprintln!("1GiB {:?} second session max {:?}", t.elapsed(), worst);
        assert_eq!(
            std::fs::metadata(r.path().join("large")).unwrap().len(),
            1 << 30
        );
        drop((s, b));
        let _ = p.kill();
        let _ = q.kill();
        p.wait().unwrap();
        q.wait().unwrap();
    }
}
