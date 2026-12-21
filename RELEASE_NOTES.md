# Kavro v0.7.33

- 修复 `DbGrid.tsx` 中 `useEffect` 在 `activeFormRow` 声明前引用导致的 TypeScript 编译错误（TS2448 / TS2454），确保 `v0.7.32` 全部功能正常构建发版。
- 包含 `v0.7.32` 全部更新：单条记录 JSON 高亮视图、移除查询行尾 `+` 号、刷新 ▾ 拆分菜单、底部 SQL 预览条、右侧表对象信息侧栏、智能单元格编辑器、多列排序角标、SQL 结果钉住/EXPLAIN 风险卡片/Ctrl+点击表名直达、Redis 目录批量设置 TTL 及表名悬停摘要。
