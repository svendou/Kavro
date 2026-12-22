# Kavro v0.7.38

- **增强数据库连接 URL 特殊字符容错**：`src/dbUrl.ts` 在解析前先安全规范化 userinfo 段落，支持直接粘贴含未转义 `#`、`?`、`@`、`%` 的密码（包括 IPv6 主机），并补充单元测试。
- **全面加固 Rust 生产代码共享锁**：将 `credentials.rs`、`terminal.rs`、`settings.rs`、`github.rs`、`logs.rs`、`local_terminal.rs`、`main.rs`、`ssh.rs` 中的 `.lock().unwrap()` 统一替换为毒锁恢复，消除单次异常引发的连锁 panic 风险。
- **规范 `remote_db::read` 作用域**：将仅供测试使用的 `read` 从 `#[allow(dead_code)]` 改为 `#[cfg(test)]`，不再编入生产产物。
- **消除 `dbClient` 动静态混用导入**：清理 `DatabaseWorkspace.tsx` 与 `DbToolsModal.tsx` 中重复的动态 `import("./dbClient")`，统一复用顶部静态导入，消除 Vite chunk 告警。
