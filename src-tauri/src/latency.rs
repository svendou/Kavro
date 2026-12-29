use crate::Reply;
use serde::Serialize;
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;

const DEFAULT_LATENCY_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_BANNER_BYTES: usize = 4096;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Latency {
    Measured { milliseconds: u32 },
    TimedOut,
    Unreachable,
}

async fn read_ssh_banner(stream: &mut tokio::net::TcpStream) -> bool {
    let mut collected = Vec::with_capacity(128);
    let mut chunk = [0u8; 256];
    while collected.len() < MAX_BANNER_BYTES {
        let Ok(read) = stream.read(&mut chunk).await else {
            return false;
        };
        if read == 0 {
            return false;
        }
        collected.extend_from_slice(&chunk[..read]);
        if collected.starts_with(b"SSH-")
            || collected.windows(5).any(|window| window == b"\nSSH-")
        {
            return true;
        }
    }
    false
}

async fn measure_ssh_latency_with_timeout(
    hostname: &str,
    port: u16,
    timeout: Duration,
) -> Latency {
    let start = Instant::now();
    let probe = async {
        let Ok(mut stream) = tokio::net::TcpStream::connect((hostname, port)).await else {
            return Latency::Unreachable;
        };
        let _ = stream.set_nodelay(true);
        if read_ssh_banner(&mut stream).await {
            Latency::Measured {
                milliseconds: start.elapsed().as_millis().max(1) as u32,
            }
        } else {
            Latency::Unreachable
        }
    };
    tokio::time::timeout(timeout, probe)
        .await
        .unwrap_or(Latency::TimedOut)
}

#[tauri::command]
pub async fn measure_ssh_latency(hostname: String, port: u16) -> Reply<Latency> {
    let hostname = hostname.trim();
    let hostname = hostname
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(hostname);
    if hostname.is_empty() || port == 0 {
        return Err("请输入有效的主机地址和端口".into());
    }
    Ok(measure_ssh_latency_with_timeout(hostname, port, DEFAULT_LATENCY_TIMEOUT).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn measures_latency_after_receiving_ssh_banner() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_millis(25)).await;
            let _ = socket.write_all(b"SSH-2.0-OpenSSH_9.0\r\n").await;
        });

        let result =
            measure_ssh_latency_with_timeout("127.0.0.1", port, Duration::from_secs(2)).await;
        server.await.unwrap();
        match result {
            Latency::Measured { milliseconds } => assert!(milliseconds >= 20),
            other => panic!("expected Measured, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn reports_unreachable_when_proxy_closes_without_banner() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            drop(socket);
        });

        let result =
            measure_ssh_latency_with_timeout("127.0.0.1", port, Duration::from_secs(2)).await;
        server.await.unwrap();
        assert_eq!(result, Latency::Unreachable);
    }

    #[tokio::test]
    async fn reports_timeout_when_proxy_accepts_tcp_but_never_sends_banner() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (_socket, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_millis(400)).await;
        });

        let result =
            measure_ssh_latency_with_timeout("127.0.0.1", port, Duration::from_millis(120)).await;
        server.await.unwrap();
        assert_eq!(result, Latency::TimedOut);
    }
}
