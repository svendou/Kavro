use crate::Reply;
use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Latency {
    Measured { milliseconds: u32 },
    TimedOut,
    Unreachable,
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
    let start = Instant::now();
    let connection = tokio::net::TcpStream::connect((hostname, port));
    Ok(
        match tokio::time::timeout(Duration::from_secs(3), connection).await {
            Ok(Ok(_)) => Latency::Measured {
                milliseconds: start.elapsed().as_millis().max(1) as u32,
            },
            Ok(Err(_)) => Latency::Unreachable,
            Err(_) => Latency::TimedOut,
        },
    )
}
