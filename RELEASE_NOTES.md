# Kavro v0.7.45

- **并发扫描与取消体验**：
  - 新增并发池 `src/asyncPool.ts`（`mapWithConcurrency`），`ErDiagramModal`、`DataDictionaryModal`、`SchemaDiffModal` 升级为 4 并发扫描。
  - `DataDictionaryModal` 新增「取消扫描」、实时百分比与已耗时提示；`SchemaDiffModal` 新增双库扫描总进度百分比。
- **渲染性能与分包优化**：
  - `DbGrid.tsx` 新增虚拟滚动与列宽拖拽 `requestAnimationFrame` 节流，单元格渲染启用 `previewCellText` 超长摘要（不改变编辑/复制原值）。
  - 为 `DbGridFindBar`、`DbGridBatchBar`、`DbObjectInfoPane`、`DbFilterPanel` 启用 `React.memo`。
  - `vite.config.ts` 配置 `manualChunks`，拆分 `vendor-codemirror`、`vendor-xterm`、`vendor-sql`、`vendor-react`。
- **元数据缓存与交互效率**：
  - `DatabaseWorkspace.tsx` 的表元信息（`tableMetaMap`）与函数/触发器（`routines`）接入全局 `createMetadataCache` 注册表，断开重连自动失效。
  - `DbGrid.tsx` 新增按表视图状态 LRU 持久化（`frozenCount`、`hiddenCols`、列宽，上限 80 张表）。
  - Quick Jump（`Ctrl+P`）新增最近/高频访问置顶排序（上限 100 条）。
- **工程化门禁与测试**：
  - 新增零依赖 `scripts/lint-check.mjs`（检查 UTF-8 BOM、CRLF、`as any`、空 `catch`），接入 `npm run lint` 与 `scripts/pre-release-check.sh`。
  - 单元测试扩充至 **69 项全绿**。
