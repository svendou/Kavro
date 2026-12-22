# Kavro v0.7.49

修复 `v0.7.48` 代码审查报告全部前端问题（10/11 项）：

- **P1**：
  - `dbSchemaDiff.ts` / `DbToolsModal.tsx`：新增 `rewriteCreateTableSchema`，将跨 schema 建表 DDL 重写为目标 schema 并附加核查注释。
- **P2**：
  - `DbGrid.tsx`：普通 `ArrowDown` / `ArrowUp` 接入虚拟窗口导航，跨窗口自动滚动并恢复单元格焦点。
  - `dbGridPrefs.ts`：`loadGridViewPref` 自动将旧 `|` 分隔 key 迁移至 JSON 结构化 key 并删除旧项。
  - `database-grid.css` / `database-overrides.css`：`contain-intrinsic-size` 跟随 `--db-row-height` 密度变量（23px / 28px / 35px）。
  - `DbMetaModals.tsx`（`DataDictionaryModal`）：引入 `runIdRef` 代次守卫，取消立即退出 `busy`；新增 `scanTotal` 修复重试失败表进度分母。
  - `DbAnalysisModals.tsx`（`ErDiagramModal`）：跟踪 `failedTables`，存在失败表时不缓存不完整结果并显示提示。
  - `dbSqlHelpers.ts` / `DbDocument.tsx`：新增 `containsDdlStatement`，仅在真实 DDL 语句执行成功后派发 `kavro-db-ddl` 并刷新目录。
- **P3**：
  - `DbWorkspaceInlineModals.tsx`：钳制 `activeJumpIdx`，防止列表缩短后 `Enter` / 上下键越界。
  - `DbToolsModal.tsx`：统一复用 `dbProfiles.driver()` 作为引擎别名单一数据源。
- **验证**：`npm run lint` 通过、**83 / 83 单元测试通过**、`tsc --noEmit` 0 错误。
