# Kavro v0.7.46

- **Schema Diff 与建表模板修复**：
  - 抽离 `src/dbSchemaDiff.ts`，PostgreSQL 字段对比按差异分别生成 `ALTER COLUMN ... TYPE` 与 `SET NOT NULL` / `DROP NOT NULL`。
  - 拦截跨数据库引擎直接对比，避免误复用不可执行的源库 DDL。
  - 扫描出现失败表时不再缓存 partial 结果，并阻止生成误导性同步 SQL。
  - `CreateTableModal` 默认 `created_at` 字段按引擎生成类型（PostgreSQL `TIMESTAMP` / SQLite `TEXT` / MySQL `DATETIME`）。
- **异步取消与失败重试完善**：
  - `ErDiagramModal` 在外键扫描循环与写入缓存前持续检查 `alive`，避免弹窗关闭后继续请求或污染缓存。
  - `DataDictionaryModal` 部分表失败时不缓存不完整结果，并新增「重试失败表」按钮；卸载时安全忽略过期状态更新。
  - `DatabaseWorkspace.tsx` 函数与触发器加载失败时不再缓存/置空，支持再次展开重试。
- **数据网格交互修复**：
  - `DbGrid.tsx` 虚拟滚动行高随 `density`（compact 23px / normal 28px / comfortable 35px）动态同步。
  - 修复隐藏列场景下 `Tab` / `Enter` 编辑导航仍按完整列索引跳转的问题。
  - `dbGridPrefs.ts` 改为按列名持久化列宽与隐藏列（兼容旧版索引配置迁移）。
  - 修正 Quick Jump 搜索框占位提示文案。
- **质量验证**：`npm run lint` 通过，单元测试扩充至 **73 项全绿**，`tsc --noEmit` 0 错误。
