## Kavro v0.7.71

- **文件传输面板展开丝滑优化**：移除 `.dock-space` 的 `flex-basis` / `min-height` 布局过渡（彻底消除展开期间终端连续重排掉帧），改用纯 GPU `translate3d` 上浮合成动画，并为文件行启用 `content-visibility: auto`，百余文件目录秒开顺滑。
- **修复 Rust 取消测试并根治 `db_cancel` 启动竞态**：为 `QueryResult` 补充 `Debug` 派生，升级为真实临时 SQLite 文件递归查询中途取消测试；`db_cancel` 改用原子标志 `register_flag` 与 `Notify::notify_one()`，彻底消除快速取消时的监听竞态并统一取消错误文案。
- **PostgreSQL Schema Diff 真正 fields-only 提速**：新增 `tableColumns()` 仅发 1 条列元数据查询，Schema Diff 比对跳过索引、约束与唯一键冗余查询。
