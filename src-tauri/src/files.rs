use russh_sftp::{client::SftpSession, protocol::OpenFlags};
use serde::Serialize;
use std::{
    path::{Component, Path, PathBuf},
    time::{Duration, Instant},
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

pub async fn transfer(
    sftp: &SftpSession,
    local_dir: &str,
    remote_dir: &str,
    name: &str,
    upload: bool,
    progress: Channel<Progress>,
) -> Reply<()> {
    if !valid_name(name) || remote_dir.is_empty() || remote_dir.contains('\0') {
        return Err("无效的文件名或目录".into());
    }
    let local = local_path(local_dir).join(name);
    let remote = format!("{}/{name}", remote_dir.trim_end_matches('/'));
    if upload {
        let metadata = tokio::fs::metadata(&local)
            .await
            .map_err(|error| error.to_string())?;
        if !metadata.is_file() {
            return Err("请选择本地普通文件".into());
        }
        let mut source = tokio::fs::File::open(&local)
            .await
            .map_err(|error| error.to_string())?;
        let flags = OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE;
        let mut target = sftp
            .open_with_flags(remote.as_str(), flags)
            .await
            .map_err(|error| format!("无法创建远端文件 · {error}"))?;
        if let Err(error) = copy(&mut source, &mut target, metadata.len(), progress).await {
            drop(target);
            let cleanup = sftp.remove_file(remote.as_str()).await;
            return Err(if cleanup.is_err() {
                format!("{error} · 远端可能留有未完成文件")
            } else {
                error.to_string()
            });
        }
    } else {
        let metadata = sftp
            .metadata(remote.as_str())
            .await
            .map_err(|error| error.to_string())?;
        if !metadata.is_regular() {
            return Err("请选择远端普通文件".into());
        }
        let mut source = sftp
            .open(remote.as_str())
            .await
            .map_err(|error| error.to_string())?;
        let mut target = tokio::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&local)
            .await
            .map_err(|error| format!("无法创建本地文件 · {error}"))?;
        if let Err(error) = copy(&mut source, &mut target, metadata.len(), progress).await {
            drop(target);
            let cleanup = tokio::fs::remove_file(&local).await;
            return Err(if cleanup.is_err() {
                format!("{error} · 本地可能留有未完成文件")
            } else {
                error.to_string()
            });
        }
    }
    Ok(())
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
