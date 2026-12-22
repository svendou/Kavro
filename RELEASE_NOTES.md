# Kavro v0.7.37

- **修复同名列隐藏与列显示设置异常**：`hiddenCols` 改为按列索引跟踪（替代按列名），避免多表 `JOIN` 产生同名列时右键「隐藏此列」/「仅显示此列」误伤其他同名列或导致全部列被隐藏，并修复列显示设置弹窗的 React key 冲突。
- **隐藏列时自动裁剪冻结列数**：隐藏列后同步收紧 `frozenCount`，避免冻结列错位到原本靠后的列。
- **补齐浅色主题 DDL 语法高亮配色**：为 `.db-ddl-kw`、`.db-ddl-str`、`.db-ddl-ident`、`.db-ddl-comment` 增加 `[data-theme="light"]` 高对比度颜色，解决浅色模式下黄色标识符难以辨认的问题。
- **增强 DDL 高亮词法覆盖**：抽离为独立模块 `src/ddlHighlight.ts`，新增支持 `/* ... */` 块注释、MySQL 转义反引号（`` `` ``）及 PostgreSQL/SQLite 双引号标识符（`"col"`），并补齐单元测试。
- **加固更新弹窗拖拽体验**：补充 `onPointerCancel` 状态清理，并对拖拽偏移量做视口边界限制，防止将更新弹窗拖出屏幕。
- **抽离数据库连接 URL 模块并补充测试**：将 `parseDatabaseUrl` / `buildDatabaseUrl` 迁移至 `src/dbUrl.ts`，补充 `src/dbUrl.test.mjs` 覆盖 Redis 仅密码 URL、IPv6 与 MongoDB SRV 解析。
- **修复凭据读取副作用并加固 Rust 共享锁**：补齐 `read_db_credential` 的 `useEffect` 依赖并输出异常警告；将 `src-tauri/src/files.rs` 中 6 处共享 `Mutex` 的 `.lock().unwrap()` 替换为毒锁恢复，避免单次异常引发连锁 panic。
