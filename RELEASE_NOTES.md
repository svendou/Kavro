## Kavro v0.7.72

- **Schema Diff 过滤生成列与隐藏列**：自动跳过 SQLite 生成列及虚拟表隐藏列（`hidden != 0`）、PostgreSQL 生成列（`attgenerated`）与 MySQL `GENERATED` 列，避免误生成不可执行的 `ALTER TABLE ADD COLUMN`；同时让 `structure()` 复用 `tableColumns()` 消除重复列查询 SQL。
- **完善 SQLite 取消错误映射与代码质量**：`row.get_ref` 与写操作 drain 阶段统一返回「查询已取消」；`db_cancel.rs` 引入 `CancelHandle` 命名类型别名消除 Clippy `type_complexity` 告警。
