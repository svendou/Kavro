# Kavro v0.7.53

- **远程文件删除秒删快路径**：
  - 新增独立模块 `src-tauri/src/files_delete.rs`（含 3 项 Rust 单测）：删除远程目录或多选项目时，经严格路径/根目录校验与 POSIX 单引号安全转义后，优先走单次 `rm -rf --` 执行；远端不支持时自动无感回退 SFTP 递归删除。
- **远端文件工具栏恢复单行布局**：
  - `FileBrowser.tsx` 与 `glass.css` 将远端宽主机名胶囊精简为紧凑「远端」标签（悬浮仍展示完整服务器名），工具栏不再换行挤压右侧操作按钮。
- **修复 `v0.7.52` 问题报告全部 P1/P2 问题**：
  - **P1**：`DatabaseWorkspace.tsx` 允许未连接已保存 SSH 资产通过 `sshConnection` 自动建立隧道（含跳板链），不再误报「SSH 资产未连接」。
  - **P2**：`dbClient.ts` 将 `requestId` 透传至 `discover()` 与 `structure()` 全链路查询；`db_cancel.rs` 增加 60s 早取消防竞态表（含单测）。
  - **P2**：统一 `DatabaseConnect.tsx` 与后端 `remote_db.rs` 在 SSH/代理转发下的 TLS 校验规则。
  - **P2**：`dbSchemaDiff.ts` 在跨 schema 建表 DDL 残余源 schema 引用时自动注释为不可执行草稿。
- **验证**：`npm run lint` 通过、**90 / 90 单元测试通过**、`tsc --noEmit` 0 错误。
