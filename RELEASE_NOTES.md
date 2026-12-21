# Kavro v0.7.29

- 重绘全部数据库引擎图标为统一圆角微色底徽章风格（MySQL/Redis/PostgreSQL/MariaDB/SQLite/MongoDB/SQL Server/Oracle/ClickHouse/Elasticsearch/OpenSearch/CockroachDB/TiDB），移除小尺寸下模糊失真的 MySQL 轮廓线并对齐连接名称间距。
- 修复左侧连接树中环境颜色圆点（`.db-color-dot`）受通用 `flex: 1` 规则影响被拉成长椭圆的显示异常，恢复为 8×8 正圆指示点。
