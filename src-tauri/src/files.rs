use russh_sftp::{client::SftpSession, protocol::OpenFlags};
use serde::{Deserialize, Serialize};
use std::{
    path::{Component, Path, PathBuf},
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::ipc::Channel;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::Reply;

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
pub struct Progress {
    copied: u64,
    total: u64,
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

fn local_path(path: &str) -> PathBuf {
    if path.is_empty() || path == "~" {
        return home();
    }
    if let Some(tail) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        return home().join(tail);
    }
    PathBuf::from(path)
}

pub async fn list_local(path: &str) -> Reply<Directory> {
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
        let Ok(metadata) = entry.metadata().await else {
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
    Ok(Directory {
        path: display.to_string_lossy().into_owned(),
        parent: display
            .parent()
            .map(|parent| parent.to_string_lossy().into_owned()),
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

fn valid_name(name: &str) -> bool {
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

async fn copy(
    reader: &mut (impl AsyncRead + Unpin),
    writer: &mut (impl AsyncWrite + Unpin),
    total: u64,
    progress: Channel<Progress>,
) -> std::io::Result<()> {
    let mut last = Instant::now();
    let mut copied = 0;
    let mut buffer = vec![0; 64 * 1024];
    let _ = progress.send(Progress { copied, total });
    loop {
        let length = reader.read(&mut buffer).await?;
        if length == 0 {
            break;
        }
        writer.write_all(&buffer[..length]).await?;
        copied += length as u64;
        if last.elapsed() >= Duration::from_millis(100) {
            let _ = progress.send(Progress { copied, total });
            last = Instant::now();
        }
    }
    writer.flush().await?;
    writer.shutdown().await?;
    let _ = progress.send(Progress { copied, total });
    Ok(())
}

fn remote_path(dir: &str, name: &str) -> Reply<String> {
    if !valid_name(name) || !dir.starts_with('/') || dir.contains('\0') {
        return Err("无效的文件名或目录".into());
    }
    Ok(format!("{}/{name}", dir.trim_end_matches('/')))
}

fn missing(error: &russh_sftp::client::error::Error) -> bool {
    use russh_sftp::{client::error::Error, protocol::StatusCode};
    matches!(error, Error::Status(status) if status.status_code == StatusCode::NoSuchFile)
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

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Change {
    Create { name: String },
    Rename { name: String, next: String },
    Delete { name: String },
}

pub async fn change(sftp: Option<&SftpSession>, directory: &str, change: Change) -> Reply<()> {
    if let Some(sftp) = sftp {
        match change {
            Change::Create { name } => sftp.create_dir(remote_path(directory, &name)?).await,
            Change::Rename { name, next } => {
                sftp.rename(
                    remote_path(directory, &name)?,
                    remote_path(directory, &next)?,
                )
                .await
            }
            Change::Delete { name } => {
                let path = remote_path(directory, &name)?;
                if sftp
                    .symlink_metadata(path.as_str())
                    .await
                    .map_err(|error| error.to_string())?
                    .is_dir()
                {
                    sftp.remove_dir(path).await
                } else {
                    sftp.remove_file(path).await
                }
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
            Change::Delete { name } => {
                let path = resolve(&name)?;
                if tokio::fs::symlink_metadata(&path)
                    .await
                    .map_err(|error| error.to_string())?
                    .is_dir()
                {
                    tokio::fs::remove_dir(path).await
                } else {
                    tokio::fs::remove_file(path).await
                }
            }
        }
        .map_err(|error| error.to_string())
    }
}

const MAX_EDIT_BYTES: usize = 1024 * 1024;
const COLLISION: &str = "KAVRO_TARGET_EXISTS";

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

async fn remote_stage(
    sftp: &SftpSession,
    dir: &str,
    permissions: Option<u32>,
) -> Reply<(String, russh_sftp::client::fs::File)> {
    let temp = remote_path(dir, &format!(".kavro-{}.part", uuid::Uuid::new_v4()))?;
    let mode = russh_sftp::protocol::FileAttributes {
        permissions: Some(permissions.unwrap_or(0o600) & 0o777),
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
        Ok(())
    } else {
        Err("此 SFTP 服务器不支持原子替换，原文件已保留".into())
    }
}

pub async fn save_remote_text(
    sftp: &SftpSession,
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

pub async fn transfer(
    sftp: &SftpSession,
    local_dir: &str,
    remote_dir: &str,
    name: &str,
    upload: bool,
    overwrite: bool,
    progress: Channel<Progress>,
) -> Reply<()> {
    let remote = remote_path(remote_dir, name)?;
    let local = local_path(local_dir).join(name);
    if upload {
        let metadata = tokio::fs::metadata(&local)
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
        let (temp, mut target) = remote_stage(
            sftp,
            remote_dir,
            existing.and_then(|metadata| metadata.permissions),
        )
        .await?;
        let result = async {
            copy(&mut source, &mut target, metadata.len(), progress)
                .await
                .map_err(|error| error.to_string())?;
            if overwrite {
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
        if result.is_err() {
            let _ = sftp.remove_file(temp.as_str()).await;
        }
        result
    } else {
        let metadata = sftp
            .metadata(remote.as_str())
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
        copy(&mut source, &mut target, metadata.len(), progress)
            .await
            .map_err(|error| error.to_string())?;
        drop(target);
        let persisted = if overwrite {
            temp.persist(&local)
        } else {
            temp.persist_noclobber(&local)
        };
        persisted.map(|_| ()).map_err(|error| {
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
    #[test]
    fn transfer_accepts_only_single_names() {
        assert!(super::valid_name("设置.toml"));
        for name in ["", "..", "../config", "/etc/passwd", "a\\b"] {
            assert!(!super::valid_name(name));
        }
    }
}
