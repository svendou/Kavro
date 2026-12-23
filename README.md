<div align="center">
  <img src="public/kavro.png" width="112" alt="Kavro 标志">

  <h1>Kavro</h1>

  <p>在一个桌面工作台中连接 SSH、传输文件、查看 Docker 和监控主机。</p>

  <p>
    <a href="https://github.com/svendou/Kavro/releases/latest"><img src="https://img.shields.io/github/v/release/svendou/Kavro" alt="最新发布版本"></a>
    <a href="https://github.com/svendou/Kavro/releases"><img src="https://img.shields.io/github/downloads/svendou/Kavro/total" alt="累计下载量"></a>
    <img src="https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS%20%7C%20Linux-147E79" alt="支持 Windows、macOS 和 Linux">
  </p>

  <p><a href="https://github.com/svendou/Kavro/releases/latest"><strong>下载安装</strong></a> · <a href="#快速上手">快速上手</a> · <a href="https://github.com/svendou/Kavro/issues">问题反馈</a></p>
</div>

Kavro 使用 Tauri v2、Rust、React 和 xterm.js 构建。连接服务器后，可以在同一个 SSH 会话下打开远端文件、查看主机指标、管理 Docker 容器。常用主机和命令可以分组，换设备时可通过加密备份恢复。

![Kavro 工作台显示按环境分组的演示 SSH 资产](docs/images/workspace.png)

## 目录

- [主要功能](#主要功能)
- [下载安装](#下载安装)
- [快速上手](#快速上手)
- [数据与安全](#数据与安全)
- [从源码构建](#从源码构建)
- [反馈与贡献](#反馈与贡献)

## 主要功能

- **资产管理**。为 SSH 主机建立文件夹，支持密码、私钥和 SSH Agent 登录。可从「同步与备份 → 导入三方配置」预览并迁移 OpenSSH、MobaXterm、Xshell 和 FinalShell 的 SSH 会话。
- **SSH 终端**。在多标签、分屏或独立窗口中工作。支持查找、字号缩放、划选复制和行内命令建议。开启 Bash 终端增强时，可在「外观与字体」让 SSH 的 `ls` 文件配色跟随 Kavro 终端主题。切换此开关后需重新连接。按 `Tab` 接受当前显示的建议，平时仍可使用远端 Shell 的补全。
- **SFTP 文件管理**。并排浏览本机和服务器文件，上传或下载文件与目录。可直接在内置编辑器中修改远端 UTF-8 文本，编辑器可为 JSON、YAML、Shell 等格式高亮。v0.1.14 起增加 Python、Java、JavaScript 和 TypeScript 等语言。
- **Docker 与监控**。查看远端镜像和容器，查看容器日志或进入容器终端。在 Linux 主机上查看 CPU 核数与占用、内存、磁盘容量和网络速率。
- **快捷指令**。将常用命令或脚本分组保存，使用占位符填写参数。右侧面板显示收藏指令。
- **个性化设置**。独立调整界面主题与终端配色，默认终端字体为 JetBrains Mono。可自定义快捷键、终端日志目录及本地配置文件位置。
- **同步与更新**。使用 GitHub 私有仓库加密同步设置、SSH 主机资料和快捷指令，也可导出加密备份。在「关于 Kavro」可查看当前版本和检查更新。发现新版时，弹窗显示版本号、改动和下载进度。

## 下载安装

在发布页选择当前系统和芯片对应的文件。每个版本实际提供的文件以该版本的资产列表为准。 [下载最新版](https://github.com/svendou/Kavro/releases/latest)

| 平台 | 安装文件 | 安装方式 |
| --- | --- | --- |
| Windows x64 | `Kavro_<版本>_x64-setup.exe` | 运行安装程序，默认目录为 `C:\Program Files\Kavro` |
| Windows ARM64 | `Kavro_<版本>_arm64-setup.exe` | 使用 ARM64 安装程序 |
| macOS Apple Silicon | `Kavro_<版本>_macOS_Apple-Silicon.dmg` | 打开 DMG 并将 Kavro 拖入「应用程序」 |
| macOS Intel | `Kavro_<版本>_macOS_Intel.dmg` | 使用 Intel 版 DMG，安装方式相同 |
| Linux | `.deb`、`.rpm`、`.AppImage` | Debian/Ubuntu 选 DEB，Fedora 等 RPM 系发行版选 RPM，也可运行 AppImage |

macOS 要求 macOS 13 Ventura 或更新版本。Linux 下载时需要核对包名中的架构标识，`amd64` 与 `x86_64` 对应 x64，`arm64` 与 `aarch64` 对应 ARM64。

### Homebrew

Homebrew 按 Mac 芯片选择 DMG，并使用对应的 SHA-256 校验值。

```sh
brew tap svendou/kavro https://github.com/svendou/Kavro
brew install --cask svendou/kavro/kavro
brew upgrade --cask svendou/kavro/kavro
```

### 校验与更新

发布页提供 `SHA256SUMS.txt`。可在 Windows PowerShell 中用下面的命令获取安装包校验值，并与清单比对。将示例文件名替换为实际下载的文件名。

```powershell
Get-FileHash -LiteralPath '.\Kavro_<version>_x64-setup.exe' -Algorithm SHA256
```

在「关于 Kavro」检查更新。Windows、macOS 和 Linux AppImage 可使用应用内更新。DEB 和 RPM 可从发布页下载对应安装包升级。

## 快速上手

1. **添加主机。** 在「资产列表」点「新建 SSH 连接」，填写主机与认证信息。也可导入现有的 OpenSSH 配置。
2. **确认连接。** 首次连接时可展开详情，与管理员提供的主机密钥指纹核对。确认后进入终端。
3. **浏览文件。** 展开「文件传输」查看两端目录，使用文件行的上传或下载操作。双击远端文本文件可用内置编辑器打开，保存快捷键为 Windows/Linux 的 `Ctrl+S` 或 macOS 的 `⌘S`。
4. **查看服务。** 进入 Docker 工作区查看镜像、容器与日志。Docker 操作使用当前 SSH 账号的权限。
5. **保存常用操作。** 在「快捷指令库」创建命令或脚本，用收藏把常用条目放到右侧面板。在已连接的 SSH 主机终端提示符处输入 `@` 和脚本名，按回车打开确认框，填好参数后再按回车运行。主机需要提供 SFTP 和对应的脚本解释器。

## 数据与安全

- **本地配置。** 在「设置 → 配置与更新」查看当前 `config.json` 路径、更改存放位置或恢复默认目录。终端日志在「设置 → 终端」启用，可使用系统默认日志目录或选择自定义路径。
- **SSH 凭据。** 选择记住密码或私钥口令后，凭据由系统凭据库保管。Linux 需要当前桌面会话提供 Secret Service。
- **GitHub 同步。** 在「设置 → 同步与备份」点击「连接 GitHub」，在浏览器输入设备码并授权。Kavro 会为当前账号准备私有同步仓库，默认名称为 `kavro-sync`。输入加密口令并点击「确认口令」后可使用「上传」或「同步」，其他设备需使用同一口令。「使用现有私有仓库或令牌」中可以选择已有仓库。配置在本机使用 AES-256-GCM 加密。
- **同步范围。** 同步数据包括软件设置、主机资料、快捷指令和数据库连接配置（含 SQLite 路径，不含数据库文件、数据库密码及会话 ID）。手动上传与同步可通过同一加密备份迁移已保存的 SSH 密码。私钥口令保存在各设备的系统凭据库。本机日志路径、SFTP 本地目录和窗口布局按设备保留。
- **网络代理。** 在「设置 → 网络」填写 HTTP、HTTPS 或 SOCKS5 代理地址。应用内的 GitHub 登录、同步和更新使用该代理。浏览器授权页面使用浏览器自己的代理设置。
- **更新校验。** 应用内更新安装前会验证签名。

## 从源码构建

使用 Node.js 22、npm、Rust stable，以及对应平台的 Tauri 原生工具链。Windows 需要 MSVC C++ 构建工具与 WebView2，macOS 需要 Xcode 命令行工具，Linux 需要 WebKitGTK 4.1 等系统依赖。 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)

```sh
git clone https://github.com/svendou/Kavro.git
cd Kavro
npm ci
npm run tauri dev
```

<details>
<summary><strong>项目结构</strong></summary>

| 目录 | 内容 |
| --- | --- |
| `src/` | React 界面、xterm.js 终端、SFTP 面板与 CodeMirror 文件编辑器 |
| `src-tauri/src/` | Rust 后端、SSH/SFTP、Docker、配置与系统凭据库 |
| `Casks/` | Homebrew Cask |
| `.github/` | 跨平台发布、终端验证和更新清单生成脚本 |

</details>

<details>
<summary><strong>构建与发布</strong></summary>

使用 `npm run build` 检查并构建前端，使用 `cargo test --locked --manifest-path src-tauri/Cargo.toml` 运行 Rust 测试。

推送 `v*` 标签会触发 GitHub Actions。工作流按系统和架构编译打包，检查安装产物，并验证 Linux 安装包中的 SSH 终端。全部构建任务通过后会上传安装包、更新清单、校验文件和 Homebrew Cask。 [发布工作流](.github/workflows/release.yml)

</details>

## 反馈与贡献

- **问题反馈。** 提供 Kavro 版本、系统版本和具体复现步骤。可以附上处理过的截图或日志片段。 [GitHub Issues](https://github.com/svendou/Kavro/issues)
- **改动贡献。** 在 Pull Request 中说明要解决的问题、涉及的平台和验证结果。 [Pull Requests](https://github.com/svendou/Kavro/pulls)
- **每版改动。** 查看当前开发版本的更新说明或已发布的版本记录。 [更新说明](RELEASE_NOTES.md) · [历史版本](https://github.com/svendou/Kavro/releases)

<!-- KAVRO_DB_FEATURES_START -->
### 数据库与 Redis 工作台

- **仿 Navicat 数据浏览与编辑**：多条件可视化 `WHERE` 筛选、页码与末页跳转、定时自动刷新（`3s–30s`）、多选行批量填充/删除、`Ctrl+F`/`Ctrl+H` 表内查找替换、列冻结、双击自适应列宽、行高密度切换、值查看器 JSON 语法高亮/时间戳换算/Base64·URL 解码/图片/Hex 预览、Excel·飞书 TSV 与 Markdown 导出、纯 SVG 图表预览与外键跳转。
- **SQL 编辑器与 AI 助手**：左侧 `查询 (N)` 持久化与导入/导出、可自定义 SQL 片段库与高度记忆、表/字段/表别名自动补全、运行选中/当前语句、`EXPLAIN` 慢查询高亮、批量 DML 事务（不支持跨请求手动提交或回滚）、参数化执行、结果集 Diff 对比、`Ctrl+P` 全局对象快捷跳转，以及可选 **AI SQL 助手**（OpenAI / DeepSeek / 本地 Ollama）。
- **表设计与运维管理**：行内可视化字段/索引/外键/表选项设计器、可视化新建表、用户与权限管理、快捷备份预设、明暗主题自适应 ER 关系图（可导出 SVG）、结构对比（Schema Diff）、表数据对比（Data Diff）、跨库数据传输、数据字典（Markdown/HTML）、Mock 测试数据、全库查找、会话与锁监控、连接分组与 Navicat `.ncx` 导入。
- **Redis & MongoDB 专属体验**：Redis 冒号多级命名空间树、自定义 `SCAN` 通配符扫描与目录导出、`db0`–`db15` 切换、定时自动刷新、Hash/List/Set/ZSet 键内搜索与右侧 JSON 高亮抽屉编辑、Gzip/Zlib/MessagePack 自动解码与 Python Pickle 识别、`INFO` / BigKeys / Pub/Sub 调试；MongoDB JSON 语法高亮查询与编辑。
<!-- KAVRO_DB_FEATURES_END -->
