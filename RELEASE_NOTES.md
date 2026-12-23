## Kavro v0.7.68

- **SQLite Schema Diff 性能与取消优化**：SQLite 表结构扫描仅在需要 DDL 时才查询 `sqlite_schema`，避免多表比对时的无效 I/O；并为 `sqlite_schema`、`PRAGMA index_info` 及 PostgreSQL 唯一约束查询补齐 `requestId` 透传。
- **Toast 错误级别显式化**：`notify` 支持显式传入 `tone` 级别，文件面板所有异常反馈（如剪贴板无文件、目录读取失败、后台传输调度异常等）均以红色错误 Toast 明确提示，不再依赖文案关键词猜测。
