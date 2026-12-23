## Kavro v0.7.73

- **XFTP 面板丝滑弹出**：改为首次展开后 Keep-Alive 保活 DOM（收起时视觉隐藏并禁焦，不再重复销毁/重建本地与远端文件树），配合 `.file-dock` 布局隔离与 `220ms` 缓出 GPU 抽屉动画，彻底消除再次打开时的重建卡顿与骨架屏闪动。
- **Schema Diff 列解析模块化**：将多引擎列信息解析与生成列/隐藏列过滤抽离为 `parseDiffColumns` 具名函数并补充 2 组单元测试（覆盖 SQLite 生成列/FTS 隐藏列、PostgreSQL `attgenerated`、MySQL `VIRTUAL GENERATED`）。
- **代码与文档收尾**：`db_cancel.rs` 使用 `!active.contains_key(...)` 保持 Clippy 零告警；同步更新 `README.md` 与 `docs/database-module-roadmap.md` 过时版本与加密同步边界说明。
