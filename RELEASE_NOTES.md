## Kavro v0.7.0

- 进入数据库页后，左侧栏显示已保存连接、表和视图，右侧可新建连接、预览数据和查询。
- MySQL、MariaDB 和 PostgreSQL 支持 TLS 直连，需指定数据库并通过服务器证书验证。密码仅在当前会话中使用。
- 远程查询限单条 SELECT，每页最多 100 行，建议使用只读账号。PostgreSQL 展示当前 schema。暂不支持 SSH 隧道。
- SQLite 保留本地文件、结构浏览及写入确认。
