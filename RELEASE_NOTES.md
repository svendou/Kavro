## Kavro v0.7.9

- Synchronize Cargo.lock with the release version so locked multi-platform bundles build correctly.

## Kavro v0.7.8

- 修复发布构建中 Cargo.lock 根包版本未同步导致的 locked 多平台打包失败。

## Kavro v0.7.7

- 重构数据库工作区层级，查询编辑器、结果区和连接工具栏使用独立的工作台表面与状态层。
- 连接选择器改为分类导航、搜索、家族图标和默认端口信息，修复关闭按钮、分类按钮和底部留白问题。
- 为 SQLite 和远程连接表单统一 16px 控件、固定页签内容高度、思源字体和减少动效支持。
- 保留现有数据库连接、结果复制导出和只读保护能力，未提交数据库凭据。

## Kavro v0.7.6

- 升级服务器 Rust/Cargo stable 工具链，固定项目构建环境并支持 Cargo.lock v4。
- 修复远程 SQL 只读校验对注释、CTE、SHOW、DESCRIBE、EXPLAIN 和字符串分号的处理。
- 改进 HTTP 代理并发隧道、代理认证、Redis 游标扫描、Hash/Set/Sorted Set 预览和 ClickHouse 标识符转义。
- 支持 MongoDB `authSource`、数据库连接管理、选择器搜索和结果导出。
## Kavro v0.7.5

- 重做新建数据库连接选择器，增加分类导航、网格卡片、搜索、端口提示和响应式窄屏布局。
- 连接详情继续支持常规、TLS/SSL、隧道/代理和高级配置。

## Kavro v0.7.4

- 修正 TiDB 1235 只读事务兼容问题。TiDB 不支持该事务时仅限制单条 SELECT，请使用只读账号。
- 左侧加号或右键选择数据库类型，再打开连接设置。主机默认 localhost，端口按类型填写。
- MongoDB、Redis、SQL Server、Oracle、ClickHouse、Elasticsearch 和 OpenSearch 提供有限只读预览。Oracle 需另装 Instant Client。云服务按兼容协议提供预设。
- 按驱动提供超时、默认库、SSL、已连接 SSH 资产与 HTTP 代理设置。TCP 转发需显式关闭数据库 TLS，仅限可信网络。ClickHouse、Elasticsearch 与 OpenSearch 使用原生 HTTP 代理，可保留 HTTPS。
- GitHub 同步包含数据库连接配置和 SQLite 文件路径，不包含数据库密码、文件内容和会话 ID。
