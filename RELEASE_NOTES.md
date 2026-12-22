# Kavro v0.7.52

- **修复 Rust 编译问题**：补全 `src-tauri/src/ssh.rs` 中 SSH Agent 认证早返回分支的 `Self::authenticated(..., jump_remote)` 第 4 个参数，确保 Agent 认证经由跳板机连接时正常持有跳板会话并编译通过。
- 包含 `v0.7.51` 全部特性（左侧资产树单行紧凑重设计、仅看在线筛选、资产表地址/端口排序、SSH 失败单次跳板机连接、数据库直选已保存 SSH 主机自动隧道、Rust `db_cancel` 可中断查询）。
