## Kavro v0.1.2

本版修正了启动时的空白窗口和连接 OpenSSH 时偶发的 Shell 启动失败。发布流程验证了打包后的 Linux 终端可执行命令，并检查 macOS 镜像内的两种 CPU 架构。预览版采用 Tauri v2、Rust、React 19 和 xterm.js。

- 本地终端、SSH 多标签和上下／左右分屏。
- SSH 密码或私钥认证。首次连接手动核对 SHA-256 指纹。
- 分组与搜索、三态 Xftp 双栏、单文件上传和下载。远端 Shell 已输出 OSC 7 时可跟随目录。
- Linux 主机监控和 Docker 容器、镜像浏览及常用管理操作。

| 系统 | 安装包 |
| --- | --- |
| Windows 10/11 | 按架构选 x64 或 ARM64 的 NSIS `.exe` |
| macOS 13+ | M 系列（Apple Silicon，ARM64）和 Intel（x86_64）共用 `Kavro_0.1.2_macOS_Apple-Silicon_and_Intel.dmg` |
| Linux x64 | 按发行版选 `.deb`、`.rpm` 或 `.AppImage` |

`SHA256SUMS.txt` 提供全部安装包的 SHA-256 校验值。此预览版的 Windows 安装包和 macOS DMG 使用未签名／未公证的公开构建配置。多级跳板、端口转发、加密 GitHub 同步、自动更新和穿透传输列入后续开发范围。
