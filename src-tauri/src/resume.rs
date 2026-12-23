use super::*;
use tokio::io::{AsyncSeek, AsyncSeekExt};

#[derive(PartialEq)]
pub(super) enum Check {
    Mismatch,
    Compared,
    Hashed,
}

fn prefix_command(path: &str, length: u64) -> Option<String> {
    if !path.starts_with('/') || path.contains('\0') || path.len() > 4096 {
        return None;
    }
    // Only octal digits and escapes cross the login shell. Preserve trailing newlines.
    let encoded = path
        .bytes()
        .map(|byte| format!("\\{byte:03o}"))
        .collect::<String>();
    Some(format!(
        "p=$(printf '{encoded}x') && head -c {length} < \"${{p%x}}\" | sha256sum"
    ))
}

async fn local_digest(
    file: &mut tokio::fs::File,
    length: u64,
    flow: &Flow,
) -> std::io::Result<String> {
    let mut left = length;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    while left > 0 {
        flow.acquire(0).await;
        let size = left.min(buffer.len() as u64) as usize;
        file.read_exact(&mut buffer[..size]).await?;
        hash.update(&buffer[..size]);
        left -= size as u64;
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub(super) async fn matches(
    flow: &Flow,
    path: &str,
    local: &mut tokio::fs::File,
    remote_file: &mut (impl AsyncRead + AsyncSeek + Unpin),
    length: u64,
    total: u64,
) -> std::io::Result<Check> {
    if length > total {
        return Ok(Check::Mismatch);
    }
    if length >= 256 * 1024 {
        if let (Some(remote), Some(command)) = (
            flow.remote.as_ref().and_then(Weak::upgrade),
            prefix_command(path, length),
        ) {
            flow.acquire(0).await;
            if let Ok(output) = remote.exec_digest(&command, length).await {
                if let Some(digest) = output
                    .trim()
                    .strip_suffix("  -")
                    .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
                {
                    if local_digest(local, length, flow).await? == digest {
                        remote_file.seek(std::io::SeekFrom::Start(length)).await?;
                        return Ok(Check::Hashed);
                    }
                    local.rewind().await?;
                }
            }
        }
    }
    verified_offset(flow, local, remote_file, length, total)
        .await
        .map(|ok| if ok { Check::Compared } else { Check::Mismatch })
}

pub(super) async fn verify_result(
    flow: &Flow,
    path: &str,
    local: &mut tokio::fs::File,
    length: u64,
    cancel: &CancellationToken,
) -> Reply<()> {
    let verify = async {
        let remote = flow
            .remote
            .as_ref()
            .and_then(Weak::upgrade)
            .ok_or("连接已关闭")?;
        let command = prefix_command(path, length).ok_or("无效的校验路径")?;
        local.rewind().await.map_err(|e| e.to_string())?;
        let digest = local_digest(local, length, flow)
            .await
            .map_err(|e| e.to_string())?;
        if remote.exec_digest(&command, length).await?.trim() != format!("{digest}  -") {
            return Err("续传校验失败，请重试".into());
        }
        Ok(())
    };
    tokio::select! {
        _=cancel.cancelled()=>Err("传输已取消".into()),
        result=verify=>result,
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    #[tokio::test]
    async fn hashes_exact_prefix_and_quotes_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("空 格'$(false)\n");
        std::fs::write(&path, b"abcdef").unwrap();
        let output = std::process::Command::new("sh")
            .arg("-c")
            .arg(prefix_command(path.to_str().unwrap(), 3).unwrap())
            .output()
            .unwrap();
        let mut file = tokio::fs::File::open(path).await.unwrap();
        let actual = local_digest(&mut file, 3, &Flow::default()).await.unwrap();
        assert_eq!(
            String::from_utf8(output.stdout).unwrap().trim(),
            format!("{actual}  -")
        );
        assert!(prefix_command("relative", 3).is_none());
    }
}
