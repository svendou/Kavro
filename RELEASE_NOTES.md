## Kavro v0.1.5

- 启用加密 OpenSSH 私钥解锁，支持使用系统凭据库中的私钥口令重连。
- 单击服务器可连接或返回已有会话。主机行和终端标签显示连接状态。编辑、复制、清除凭据和移除主机位于主机操作菜单。
- 可选择在成功认证后，把 SSH 密码或私钥口令存入系统凭据库。Linux 使用桌面提供的 Secret Service。
- 面包屑和 Xftp 跟随当前焦点分屏。切到 Docker 管理时，终端标签和 Xftp 仍可使用。
- Docker 容器和镜像改用操作菜单。删除镜像前检查引用，强制删除和清理匿名卷需在确认窗口中明确选择。
- 压缩顶栏，移除底部通栏，将 Xftp 控件移到远端工具栏，并校准工作台状态配色。
- Windows x64 和 ARM64 的全新安装默认使用 `C:\Program Files\Kavro`。系统级安装需要管理员权限。

| 系统 | 安装包 |
| --- | --- |
| Windows 10/11 | 按架构选 x64 或 ARM64 的 NSIS `.exe` |
| macOS 13+ | M 系列与 Intel 共用 `Kavro_0.1.5_macOS_Apple-Silicon_and_Intel.dmg` |
| Linux x64 | 按发行版选 `.deb`、`.rpm` 或 `.AppImage` |

`SHA256SUMS.txt` 包含六个安装包的校验值。Windows 安装包尚未签名，macOS DMG 尚未公证。
