# Kavro v0.7.39

- **抽离行内 Markdown 解析模块并补充单测**：将 `Updates.tsx` 中的 `renderInlineMarkdown` 拆分为独立纯函数模块 `src/inlineMarkdown.ts`，补齐 `src/inlineMarkdown.test.mjs` 覆盖加粗、行内代码、未闭合与空分隔符边界。
- **开始拆分 `DbGrid.tsx`**：将「列显示设置」弹窗独立为 `src/DbGridColsModal.tsx`，降低数据表主组件体积与后续改动耦合。
- **统一源码编码与行尾规范**：将 `src/DbToolsModal.tsx` 由 UTF-8 BOM + CRLF 统一规范为 UTF-8 无 BOM + LF，与 `.gitattributes` 保持一致。
