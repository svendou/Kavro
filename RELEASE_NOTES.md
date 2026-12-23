## Kavro v0.7.74

- **XFTP 原生推拉抽屉动画与状态机**：移除此前空洞内缩放上浮动画，改为 `flex-basis` 200ms 原生平滑推拉展开/收起；抽离 `dockTransition` 状态机统一处理 `collapsed ↔ split`、`full → split / collapsed` 与 `prefers-reduced-motion`（附 2 组单元测试），滑动期间锁定子面板目标高度防止内部重排挤压，并暂停终端 `fit()` 待动画结束后一次性重排。
- **XFTP Keep-Alive 禁用边界完整化**：收起态面板同步设置 `inert` 与 `aria-hidden`，自动关闭面板私有临时弹窗与内置编辑器，同时将全局传输队列与冲突确认框移出 `inert` 容器以保障后台传输交互。
- **Rust 代码格式清零**：对 `src-tauri/` 全量执行 `cargo fmt --all`，消除全部格式差异。
