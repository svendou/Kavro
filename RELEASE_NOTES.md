## Kavro v0.7.10

- 修复 SSH 超时后重新连接无响应、分屏重连与自动倒计时冲突。
- 数据库工作区支持多连接树、PostgreSQL schema、独立标签和 SQL 编辑器，增加查询历史、选中执行与多结果集。
- MySQL、PostgreSQL 和 SQLite 增加结构查看、表设计、事务网格编辑和 SQL 转储。写入需明确确认，转储不替代数据库原生备份。
- 增加 Redis 键操作和 MongoDB 文档编辑。SSL 由用户选择，数据库密码可存入系统钥匙串，GitHub 同步排除凭据和证书路径。
