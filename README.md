# Kavro

Kavro 是 Tauri v2、Rust、React 19 和 xterm.js 构建的桌面终端工作台。终端、SFTP、主机遥测与 Docker 使用同一个已验证的 SSH 连接。

从 [GitHub Releases](https://github.com/svendou/Kavro/releases) 获取 Windows x64/ARM64、macOS Apple Silicon/Intel 或 Linux x64/ARM64 安装包。每版的 `SHA256SUMS.txt` 包含全部下载文件的校验值。

## 使用

1. 打开 Kavro，在「资产列表」添加 SSH 主机。
2. 选择密码或本机 SSH 私钥。首次连接时与管理员提供的 SHA-256 指纹核对后信任。
3. 在 Xftp 面板查看本机和远端文件，点击文件行的箭头上传或下载。传输遇到同名目标会要求确认。
4. 打开主机监控或 Docker 工作区，查看当前 SSH 主机的信息。Docker 操作依赖当前 SSH 账号的 Docker 权限。

主机名称、地址、分组、私钥路径和受信任指纹保存在该设备的应用配置中。勾选保存凭据后，成功认证的密码或私钥口令由系统凭据库保存。Linux 需要可用的 Secret Service。

## 开发与发布

```sh
npm ci
npm run tauri dev
```

发布工作流由 `v*` 标签触发。GitHub Actions 按平台编译并在全部任务通过后上传安装包和校验文件。应用通过签名校验安装更新。

### Homebrew（macOS）

```sh
brew tap svendou/kavro https://github.com/svendou/Kavro
brew install --cask svendou/kavro/kavro
```

Homebrew 会选择对应 Apple Silicon 或 Intel 的安装包并校验 SHA-256。使用 `brew upgrade --cask svendou/kavro/kavro` 更新。
