# Kavro v0.7.34

- 修复左侧连接树环境颜色圆点（`.db-color-dot`）全部变灰的 CSS 优先级问题，恢复生产(红)/预发(蓝)/测试(黄)/开发(绿)正常显色。
- 连接弹窗新增 **URL 连接串粘贴解析**：顶部支持直接粘贴 `mysql+aiomysql://`、`mysql+pymysql://`、`postgresql+asyncpg://`、`redis://`、`rediss://`、`mongodb://`、`mongodb+srv://` 等连接串，自动解析并回填主机、端口、用户名、密码、数据库、charset、authSource 及 SSL 开关；协议与当前所选类型不一致时给出提示。
- 连接弹窗新增「**复制 URL**」按钮（默认脱敏复制，`Shift+点击` 复制含密码完整 URL）。
- 精简连接弹窗主表单：仅保留高频连接字段与必填数据库/服务名；将非必填的「初始数据库（可选）」、「认证数据库 (authSource)」及「自定义数据库」列表统一移至「网络与高级」Tab。
