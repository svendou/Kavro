## Kavro v0.1.7

- 更新 Kavro 标志，应用和安装包使用透明圆角图标。
- 工作台改用深色灰阶配色和内置 JetBrains Mono，收紧左栏间距，Windows 改为单层标题栏。
- 资产列表右键可新建文件夹或 SSH 连接。本地终端入口已移除，新连接默认使用 root 和端口 22。双击已打开的主机可新开窗口。
- 密码框支持显示和隐藏密码。编辑 SSH 连接时可查看系统凭据库中保存的密码。
- 快捷指令可保存常用命令或多行 Bash 脚本。填入 SSH 终端后按 Enter 执行。Bash 终端支持 Tab 接受命令建议。
- Xftp 默认收起。目录顶部的 `..` 可返回上一级，文件夹使用 macOS 风格的蓝色图标，文件按类型着色。
- 主机监控显示逻辑核心数、根分区总容量和已用容量。容器日志默认显示最近 200 条，可在独立的大窗口中查看。
- 应用自动发现新版本。「关于 Kavro」支持手动检查，以及 Windows、macOS、Linux AppImage 的签名更新。

v0.1.6 用户需手动安装本版一次。Windows 默认安装到 `C:\Program Files\Kavro`。macOS 13+ DMG 同时支持 Apple Silicon 和 Intel。Linux x64 提供 DEB、RPM 和 AppImage。
