## Kavro v0.7.67

- **恢复文件面板全部操作反馈**：将文件移动、删除、新建、重命名、权限修改、在线保存以及流控/剪贴板/目录选择异常统一接入全局居中 Toast 提示；后台传输调度异常同步写入全局传输中心历史并保留一键重试入口。
- **补全 Schema Diff 取消链路**：新增表 DDL 生成阶段的 `structure()` 查询同步登记 `requestId`，取消扫描时可立即中止后台查询；同时清理 `FileDock` 中已废弃的 `TransferStatus`、`outcomes` 等死代码。
- **代码可读性优化**：将 `buildGroupedJumpOptions` 重构为具名 options 对象传参，统一跳板机选项调用风格。
