## Kavro v0.7.70

- **补全 SQLite 查询与结构扫描取消链路**：`database_inspect` 和 `database_query` 统一接入 `db_cancel` 与 SQLite `progress_handler` 原子取消标志，点击取消可立即中止后台查询并释放文件锁，与远程数据库取消体验完全一致。
- **优化 PostgreSQL Schema Diff 扫描性能**：`structure()` 在 `withDdl=false` 路径下跳过 `pg_constraint` 约束查询与建表 DDL 构造，显著减少大表库比对时的网络往返。
- **清理冗余代码与修正 Toast 提示级别**：清理 `FileBrowser` 中已下线导航/书签按钮的残留状态与导入；移除 Toast 自动推断中的「没有」误报关键词，正常空态不再误显红色错误。
