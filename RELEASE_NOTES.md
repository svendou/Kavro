# Kavro v0.7.48

修复 `v0.7.47` 代码审查报告全部 6 项 P1/P2 问题：

- **P1**：
  - `DbGrid.tsx`：虚拟滚动下 `Tab`/`Enter` 跨窗口导航自动将目标行滚入视口，并在新窗口渲染完成后恢复目标单元格焦点。
  - `DatabaseWorkspace.tsx`：监听 `kavro-db-ddl` 事件，SQL 编辑器成功执行 DDL 后按连接精确清理 `clearProfileCaches`、`tableMetaLoadedRef`、`tableMetaMap` 与 `routines`。
  - `dbSchemaDiff.ts`：补齐与 `dbProfiles.driver()` 一致的兼容数据库别名标准化（`CockroachDB`、`YugabyteDB YSQL`、`Aurora PostgreSQL`、`OceanBase (MySQL)`、`PolarDB MySQL`、`Aurora MySQL` 等）。
- **P2**：
  - `useDbMetadataCache.ts` / `dbGridPrefs.ts` / `DbMetaModals.tsx` / `DbAnalysisModals.tsx`：缓存 key 与偏好 key 改为 `JSON.stringify([...])` 结构化编码，`clearProfileCaches` 采用精确 JSON 前缀，消除 `|`、` `、`,` 碰撞与 `p1`/`p10` 误删。
  - `DbToolsModal.tsx`（`SchemaDiffModal`）：引入 `runIdRef` 代次守卫，点击「取消扫描」立即释放 `busy` 状态并丢弃迟到结果。
  - `DatabaseWorkspace.tsx` / `DbWorkspaceInlineModals.tsx`：将 `queryTick` 传入 Quick Jump 索引依赖，弹窗打开期间保存/重命名/删除查询实时刷新结果。
- **验证**：`npm run lint` 通过、**80 / 80 单元测试通过**、`tsc --noEmit` 0 错误。
