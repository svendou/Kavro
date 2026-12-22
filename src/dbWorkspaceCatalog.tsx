import {
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  Layers3,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  SquareX,
  Table2,
  TableProperties,
  Trash2,
  Unplug,
} from "lucide-react";

export const databaseCategories: Record<string, string[]> = {
  常用: ["MySQL", "PostgreSQL", "SQL Server", "Oracle", "MariaDB"],
  兼容数据库: [
    "TiDB",
    "OceanBase (MySQL)",
    "Aurora MySQL",
    "Aurora PostgreSQL",
    "CockroachDB",
    "YugabyteDB YSQL",
    "PolarDB MySQL",
  ],
  轻量数据库: ["SQLite", "Redis", "Valkey", "KeyDB", "MongoDB"],
  分析与搜索: ["ClickHouse", "Elasticsearch", "OpenSearch"],
};

export function menuIcon(label: string) {
  const Icon =
    (
      {
        新建查询: FileCode2,
        新建数据库: Database,
        新建表: Table2,
        "ER 关系图": Layers3,
        "表数据对比 (Data Diff)": TableProperties,
        "结构对比 (Schema Diff)": Layers3,
        "数据传输 (跨库)": Database,
        对象信息: Eye,
        会话监控: Server,
        "Redis 命令": FileCode2,
        "新增 Redis 键": Plus,
        删除此目录下所有键: Trash2,
        删除数据库: Trash2,
        打开连接: Plug,
        断开连接: Unplug,
        取消连接: SquareX,
        刷新: RefreshCw,
        编辑连接: Pencil,
        删除连接: Trash2,
        复制名称: Copy,
        删除表: Trash2,
        清空表: Trash2,
        设计表: TableProperties,
        打开数据: Table2,
      } as Record<string, typeof FileCode2>
    )[label] ??
    (label.startsWith("清空表") || label.startsWith("删除表")
      ? Trash2
      : label === "复制 DDL"
        ? FileCode2
        : Download);
  return <Icon size={14} />;
}
