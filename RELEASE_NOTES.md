## Kavro v0.7.77

- **修复 AI SQL 助手跨域报错**：新增 Rust 后端模块 `src-tauri/src/ai.rs`（`ai_chat_completion` 命令），桌面端通过 `reqwest` 发起 OpenAI 兼容接口请求，彻底绕开 WebView CORS 限制并支持中转站、DeepSeek 与本地 Ollama。
- **SQL 工具栏合并为清爽单行**：将目标数据库选择器与紧凑只读锁图标并入 SQL 主工具栏最左侧，消除两层堆叠感并释放更多编辑区高度。
- **右侧「对象信息」仅伸缩中间表格**：将 `DbObjectInfoPane` 移入 `DbGrid` 中间表格容器内，打开/调整对象信息时顶部工具栏、底部分页条与 SQL 预览栏保持 100% 通栏不动；同步将底部分页栏背景改为透明融入主画布。
