# Kavro v0.7.47

- **恢复按方言懒加载分块（`vite.config.ts`）**：移除过宽的 `vendor-sql` 与 `vendor-codemirror` 合包规则，恢复 `node-sql-parser` 各方言与 `sql-formatter` 的按需动态加载。
- **Quick Jump（`Ctrl+P`）索引与管理**：
  - 新增 `src/dbQuickJumpIndex.ts`（`useMemo` 预构建索引），支持 `库名/表名` 多词筛选、末尾词精确/前缀优先排序及对象类型标签（表 / 视图 / Key / 集合 / 查询）。
  - 新增「清空最近记录」按钮与 `clearQuickJumpHistory`。
- **`DbGrid` 视图管理与大表校验**：
  - 视图菜单新增「重置当前表视图布局」（配合 `removeGridViewPref`）。
  - 补充 1200 行 `comfortable` 密度（35px）虚拟滚动窗口单测。
- **`SchemaDiffModal` 体验补齐**：
  - 新增扫描期间「取消扫描」（停止后续调度且不缓存不完整结果）与完成后「导出 .sql」。
  - 修复复制差异 SQL 按钮的空 `catch`。
- **工程化收口**：
  - `DatabaseWorkspace.tsx` 抽离纯函数模块 `src/dbWorkspaceMeta.ts`（表元信息与函数/触发器 SQL 构造及解析）。
  - `.github/workflows/release.yml` 的 `frontend-tests` 接入 `node scripts/lint-check.mjs`。
  - 单元测试扩充至 **80 项全绿**，`tsc --noEmit` 0 错误。
