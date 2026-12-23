use crate::{ssh, Reply};
use tokio::io::{AsyncRead, AsyncWrite};

pub const MAX_JUMP_DEPTH: usize = 5;

pub fn check_jump_depth(depth: usize) -> Reply<()> {
    if depth > MAX_JUMP_DEPTH {
        return Err(format!("跳板机层级超过上限（最多 {MAX_JUMP_DEPTH} 跳）"));
    }
    Ok(())
}

pub fn map_jump_open_result(result: ssh::OpenResult) -> String {
    match result {
        ssh::OpenResult::Unverified { .. } => {
            "跳板机主机指纹尚未验证，请先单独连接并信任该跳板机".to_owned()
        }
        ssh::OpenResult::Credential { reason } => format!(
            "跳板机认证失败：{}",
            reason
                .unwrap_or_else(|| "请先单独连接并保存跳板机凭据，或使用免密私钥/Agent".to_owned())
        ),
        ssh::OpenResult::Connected { .. } => "跳板机连接状态异常".to_owned(),
    }
}

pub async fn open_jump_tunnel(
    jump_remote: &ssh::Remote,
    target_host: &str,
    target_port: u16,
    deadline: tokio::time::Instant,
) -> Reply<impl AsyncRead + AsyncWrite + Unpin + Send + 'static> {
    let channel = tokio::time::timeout_at(
        deadline,
        jump_remote.handle.channel_open_direct_tcpip(
            target_host.to_owned(),
            u32::from(target_port),
            "127.0.0.1",
            0,
        ),
    )
    .await
    .map_err(|_| "通过跳板机建立转发隧道超时".to_owned())?
    .map_err(|error| format!("通过跳板机转发至 {target_host}:{target_port} 失败 · {error}"))?;
    Ok(channel.into_stream())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_excessive_jump_depth() {
        assert!(check_jump_depth(0).is_ok());
        assert!(check_jump_depth(MAX_JUMP_DEPTH).is_ok());
        assert!(check_jump_depth(MAX_JUMP_DEPTH + 1).is_err());
    }

    #[test]
    fn maps_unverified_jump_host_to_clear_message() {
        let msg = map_jump_open_result(ssh::OpenResult::Unverified {
            fingerprint: "SHA256:test".into(),
            changed: false,
        });
        assert!(msg.contains("跳板机主机指纹尚未验证"));
    }
}
