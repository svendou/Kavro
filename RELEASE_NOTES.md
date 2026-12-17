## Kavro v0.7.4

- 修正 TiDB 1235 只读事务兼容问题。TiDB 不支持该事务时仅限制单条 SELECT，请使用只读账号。
- 左侧加号或右键选择数据库类型，再打开连接设置。主机默认 localhost，端口按类型填写。
- MongoDB、Redis、SQL Server、Oracle、ClickHouse、Elasticsearch 和 OpenSearch 提供有限只读预览。Oracle 需另装 Instant Client。云服务按兼容协议提供预设。
- 按驱动提供超时、默认库、SSL、已连接 SSH 资产与 HTTP 代理设置。TCP 转发需显式关闭数据库 TLS，仅限可信网络。ClickHouse、Elasticsearch 与 OpenSearch 使用原生 HTTP 代理，可保留 HTTPS。
- GitHub 同步包含数据库连接配置和 SQLite 文件路径，不包含数据库密码、文件内容和会话 ID。
