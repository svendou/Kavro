use super::*;
use tokio::io::{AsyncSeek, AsyncSeekExt};

fn prefix_command(path: &str, length: u64) -> Option<String> {
    if !path.starts_with('/') || path.contains('\0') || path.len() > 4096 {
        return None;
    }
    // Only octal digits and escapes cross the login shell. Preserve trailing newlines.
    let encoded = path.bytes().map(|byte| format!("\\{byte:03o}")).collect::<String>();
    Some(format!("p=$(printf '{encoded}x') && head -c {length} < \"${{p%x}}\" | sha256sum"))
}

async fn local_digest(file: &mut tokio::fs::File, length: u64, flow: &Flow) -> std::io::Result<String> {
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
    Ok(format!("{:x}",hash.finalize()))
}

pub(super) async fn matches(
    flow: &Flow, path: &str, local: &mut tokio::fs::File,
    remote_file: &mut (impl AsyncRead + AsyncSeek + Unpin), length: u64, total: u64
) -> std::io::Result<bool> {
    if length > total { return Ok(false); }
    if length >= 256 * 1024 {
        if let (Some(remote),Some(command)) = (flow.1.as_ref().and_then(Weak::upgrade),prefix_command(path,length)) {
            flow.acquire(0).await;
            if let Ok(output) = remote.exec(&command).await {
                if let Some(digest) = output.trim().strip_suffix("  -").filter(|s| s.len()==64 && s.bytes().all(|b| b.is_ascii_hexdigit())) {
                    if local_digest(local,length,flow).await? == digest {
                        remote_file.seek(std::io::SeekFrom::Start(length)).await?;
                        return Ok(true);
                    }
                    local.rewind().await?;
                }
            }
        }
    }
    verified_offset(flow,local,remote_file,length,total).await
}

#[cfg(all(test,target_os="linux"))]
mod tests {
    use super::*;
    #[tokio::test]
    async fn hashes_exact_prefix_and_quotes_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("空 格'$(false)\n");
        std::fs::write(&path,b"abcdef").unwrap();
        let output = std::process::Command::new("sh").arg("-c")
            .arg(prefix_command(path.to_str().unwrap(),3).unwrap()).output().unwrap();
        let mut file=tokio::fs::File::open(path).await.unwrap();
        let actual=local_digest(&mut file,3,&Flow::default()).await.unwrap();
        assert_eq!(String::from_utf8(output.stdout).unwrap().trim(),format!("{actual}  -"));
        assert!(prefix_command("relative",3).is_none());
    }
}
