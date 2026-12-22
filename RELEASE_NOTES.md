# Kavro v0.7.41

- **统一元数据缓存 Key 构造与多弹窗缓存闭环**：新增 `buildMetaCacheKey`（含单测，总计 50 项）；为 `ObjectInfoModal`、`DataDictionaryModal`、`SchemaDiffModal`、`TableSpaceModal`（PG/MySQL 双分支）接入 TTL 缓存及手动刷新/强制重算按钮，高延迟 SSH 跳板机场景下体验更顺畅。
- **数据字典导出完整性提醒**：`DataDictionaryModal` 现记录跳过的表数量并输出告警日志，若部分表读取失败会保留弹窗明确提示，避免静默关闭误导用户。
- **补齐剩余错误与风险提示可访问性**：将 `DbDesignGrid.tsx`（3 处）、`DbAiModal.tsx`（1 处）统一替换为 `<DbErrorBanner />`，并为 `Inspector.tsx` 与 `main.tsx` 中的删除风险提示框补齐 `role="alert"`。
