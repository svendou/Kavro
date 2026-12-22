# Kavro v0.7.43

- **核心数据库组件进一步模块化**：抽离 `DbWorkspaceModals.tsx`（21 个懒加载工具弹窗）、`DbGridDialogs.tsx`（单元格编辑/详情/预览弹窗）、`DbObjectInfoPane.tsx`（表对象信息与 DDL 侧栏，补齐 `onpointercancel` 清理）、`DbGridFindBar.tsx`（查找与批量替换栏）及 `dbWorkspaceCatalog.tsx`。
- **抽离 `dbGridUtils.ts` 纯函数并补全单测**：统一迁移 `estimateColumnWidth`、`toHex`、`isImagePreviewable`、`parseEnumOptions`、`isDateTimeType`、`isBoolType`、`isJsonLike`，单元测试增至 57 项。
- **虚拟滚动查找自动定位与超大 DDL 保护**：`DbGrid` 新增 `jumpToMatch` 在虚拟滚动下自动滚入匹配行；`ddlHighlight.ts` 增加 100 KB 高亮保护阈值避免主线程阻塞。
- **补齐提示框无障碍语义**：`DbAnalysisModals.tsx` 与 `DbTransferModals.tsx` 中「请先连接至少两个数据库」提示框补齐 `role="status"`。
