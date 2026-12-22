export type ColumnSpec = {
  type: string;
  nullable: boolean;
};

const MYSQL_ALIASES = new Set(["OceanBase (MySQL)", "Aurora MySQL", "PolarDB MySQL", "MariaDB", "TiDB"]);
const PG_ALIASES = new Set(["Aurora PostgreSQL", "CockroachDB", "YugabyteDB YSQL"]);

export function normalizeSchemaEngine(engine: string): string {
  if (PG_ALIASES.has(engine) || /postgres|cockroach|yugabyte/i.test(engine)) return "PostgreSQL";
  if (MYSQL_ALIASES.has(engine) || /mysql|mariadb|tidb|oceanbase/i.test(engine)) return "MySQL";
  if (/sqlite/i.test(engine)) return "SQLite";
  return engine;
}

export function defaultTimestampType(engine: string): string {
  const norm = normalizeSchemaEngine(engine);
  if (norm === "PostgreSQL") return "TIMESTAMP";
  if (norm === "SQLite") return "TEXT";
  return "DATETIME";
}

export function sameSchemaEngine(a: string, b: string): boolean {
  return normalizeSchemaEngine(a) === normalizeSchemaEngine(b);
}

export function buildColumnAlterSql(
  dstEngine: string,
  tableRef: string,
  colRef: string,
  fromSpec: ColumnSpec,
  toSpec: ColumnSpec,
): string[] {
  const typeChanged = fromSpec.type.toLowerCase() !== toSpec.type.toLowerCase();
  const nullChanged = fromSpec.nullable !== toSpec.nullable;
  if (!typeChanged && !nullChanged) return [];

  if (normalizeSchemaEngine(dstEngine) === "PostgreSQL") {
    const sqls: string[] = [];
    if (typeChanged) {
      sqls.push(`ALTER TABLE ${tableRef} ALTER COLUMN ${colRef} TYPE ${toSpec.type};`);
    }
    if (nullChanged) {
      sqls.push(
        `ALTER TABLE ${tableRef} ALTER COLUMN ${colRef} ${toSpec.nullable ? "DROP NOT NULL" : "SET NOT NULL"};`,
      );
    }
    return sqls;
  }

  return [
    `ALTER TABLE ${tableRef} MODIFY COLUMN ${colRef} ${toSpec.type}${toSpec.nullable ? " NULL" : " NOT NULL"};`,
  ];
}
