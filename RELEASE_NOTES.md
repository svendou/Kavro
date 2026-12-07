## Kavro v0.1.6

- 断开的 SSH 会话在原标签重连。Docker 视图使用自己的活动标签。
- 支持默认 Bash 的 SSH 工作目录自动上报。其他 Shell 可通过自身的 OSC 7 上报工作目录。
- Xftp 支持修改时间排序、新建目录、重命名、删除确认和同名覆盖。1 MiB 以内的 UTF-8 远端文本可在 CodeMirror 中编辑。
- Linux 主机监控显示 CPU、内存容量、根分区用量和实时网络曲线。
- 双侧栏与 Xftp 支持拖动、键盘调节和保存尺寸。终端支持查找、清屏、网页链接和可用时的 WebGL 加速。
- Docker 镜像可填写端口、挂载、环境变量和启动参数后创建容器。启动模板保存常用参数，环境变量下次手动填写。

Windows x64 和 ARM64 的全新安装默认使用 `C:\Program Files\Kavro`。macOS 13+ 的 DMG 同时支持 Apple Silicon 和 Intel。Linux x64 提供 DEB、RPM 和 AppImage。全部安装包附有 SHA-256 校验值。
