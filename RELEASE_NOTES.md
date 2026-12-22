# Kavro v0.7.51

- **左侧服务器资产树重设计与快捷筛选**：
  - 移除厚重圆角方框图标与下方 `root@IP` 副标题，改为清爽单行紧凑布局（无框 `Terminal` 图标 + 单行主机名 + 可选跳板小标签），悬浮保留完整连接信息。
  - 搜索栏新增「仅看已连接主机」一键切换按钮；资产总览表「主机地址」与「端口」列支持点击表头升降序排序。
- **SSH 连接失败单次跳板机重连**：
  - 终端直连超时或失败时，可在「重新连接」旁临时选择「经由跳板机连接…」，仅对本次会话生效，不修改原主机的直连配置。
- **数据库 SSH 隧道直选已保存主机（含跳板链）**：
  - `DatabaseConnect` 支持直接选择未打开终端的已保存 SSH 主机，后端 `remote_db.rs` 自动按需建立隧道并复用 `ssh_jump` 多跳链路；同步加固最后一处 `.lock().unwrap()` 为 `.lock_recover()`。
- **Rust 端可中断数据库查询**：
  - 新增独立模块 `src-tauri/src/db_cancel.rs`（含 2 项 Rust 单测）与 `cancel_db_query` 命令；`remote_read` 支持 `request_id` 实时取消，`DataDictionaryModal` 与 `SchemaDiffModal` 取消扫描或关闭时立即中止后端在途请求。
- **验证**：`npm run lint` 通过、**89 / 89 单元测试通过**、`tsc --noEmit` 0 错误。
