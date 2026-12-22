# Kavro v0.7.42

- **全局元数据缓存注册表与自动失效**：`useDbMetadataCache.ts` 新增 `invalidatePrefix`、`clearProfileCaches` 与 `clearAllMetadataCaches`，5 大元数据弹窗缓存自动注册，在断开连接、新建表及工具弹窗执行变更后自动清除对应连接缓存。
- **数据表行窗口虚拟渲染**：新增 `src/dbVirtualWindow.ts`（含单测，总计 53 项），`DbGrid.tsx` 在超过 200 行时自动启用虚拟窗口渲染，并在切换表/分页/结果集时自动复位滚动条至顶部。
- **抽离工作区弹窗联合类型**：将 24 种 `toolModal` 类型提取至 `src/dbWorkspaceTypes.ts`。
- **新增发布前自检脚本**：提供 `scripts/pre-release-check.sh`（自动 `rebase origin/main`、`npm test`、`tsc --noEmit`），避免与 CI 自动提交分叉。
