# Kavro v0.7.40

- **弹窗体系模块化拆分与真正按需分包**：将 `src/DbToolsModal.tsx`（2567 行 → 692 行，缩减 73%）拆分为 `DbToolsModal.tsx`、`DbMetaModals.tsx`、`DbTransferModals.tsx`、`DbRedisModals.tsx`、`DbAnalysisModals.tsx`，移除集中 re-export 并将 `DatabaseWorkspace.tsx` 中 17 处 `React.lazy` 改为直连对应子模块。
- **拆分数据库样式表**：将 `src/styles/database.css`（2748 行）按顶层规则边界拆为 `database-core.css`、`database-grid.css`、`database-tools.css`、`database-overrides.css`，并保留 `database.css` 作为入口 `@import`。
- **表格与查找性能升级**：`DbGrid.tsx` 新增 O(1) `matchSet` 查找高亮并缓存 `ids` 移除每次渲染的 `.join(",")`；`.db-grid tbody tr` 启用 `content-visibility: auto` 优化大分页渲染。
- **抽离共享工具与元数据 TTL 缓存**：新增 `src/dbSqlHelpers.ts`（统一 `sqlLit` 与 `parseCsv`）、`src/useDbSessionTabs.ts`、`src/useDbMetadataCache.ts` 并补齐单元测试（总计 49 项）；`ErDiagramModal`（含手动刷新与 `useRef` 导出 SVG）与 `ObjectInfoModal` 已接入内存缓存。
- **统一错误处理与可访问性**：治理全部 15 处空 `catch {}`，新增 `DbModalFeedback.tsx`（`DbErrorBanner` / `DbEmptyHint`）并统一 21 处错误提示框补齐 `role="alert"`。
- **Rust 共享锁封装收敛**：新增 `src-tauri/src/lock.rs` 提供 `MutexExt::lock_recover()`，全仓 9 个模块共 75 处生产共享锁完成统一收敛。
