export type ColumnSpec = {
  type: string;
  nullable: boolean;
};

export function normalizeSchemaEngine(
  engine: string,
  resolveDriver?: (engine: string) => string,
): string {
  const mapped = resolveDriver ? resolveDriver(engine) : engine;
  if (mapped === "PostgreSQL" || /postgres|cockroach|yugabyte/i.test(mapped)) return "PostgreSQL";
  if (mapped === "MySQL" || /mysql|mariadb|tidb|oceanbase/i.test(mapped)) return "MySQL";
  if (mapped === "SQLite" || /sqlite/i.test(mapped)) return "SQLite";
  return mapped;
}

export function defaultTimestampType(
  engine: string,
  resolveDriver?: (engine: string) => string,
): string {
  const norm = normalizeSchemaEngine(engine, resolveDriver);
  if (norm === "PostgreSQL") return "TIMESTAMP";
  if (norm === "SQLite") return "TEXT";
  return "DATETIME";
}

export function sameSchemaEngine(
  a: string,
  b: string,
  resolveDriver?: (engine: string) => string,
): boolean {
  return normalizeSchemaEngine(a, resolveDriver) === normalizeSchemaEngine(b, resolveDriver);
}

export function buildColumnAlterSql(
  dstEngine: string,
  tableRef: string,
  colRef: string,
  fromSpec: ColumnSpec,
  toSpec: ColumnSpec,
  resolveDriver?: (engine: string) => string,
): string[] {
  const typeChanged = fromSpec.type.toLowerCase() !== toSpec.type.toLowerCase();
  const nullChanged = fromSpec.nullable !== toSpec.nullable;
  if (!typeChanged && !nullChanged) return [];

  if (normalizeSchemaEngine(dstEngine, resolveDriver) === "PostgreSQL") {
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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function rewriteCreateTableSchema(
  ddl: string,
  srcSchema: string | undefined,
  dstSchema: string | undefined,
  tableName: string,
  engine: string,
  resolveDriver?: (engine: string) => string,
): { sql: string; rewritten: boolean; warning?: string } {
  const normalized = ddl.trim().endsWith(";") ? ddl.trim() : ddl.trim() + ";";
  const from = (srcSchema || "").trim();
  const to = (dstSchema || "").trim();
  if (!from || !to || from === to) {
    return { sql: normalized, rewritten: false };
  }
  const pg = normalizeSchemaEngine(engine, resolveDriver) === "PostgreSQL";
  const q = pg ? '"' : "`";
  const targetQualified = `${q}${to}${q}.${q}${tableName}${q}`;
  const re = new RegExp(
    `(\\bCREATE\\s+(?:TEMP(?:ORARY)?\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)${q}?${escapeRegExp(from)}${q}?\\s*\\.\\s*${q}?${escapeRegExp(tableName)}${q}?`,
    "i",
  );
  if (re.test(normalized)) {
    const rewrittenSql = normalized.replace(re, `$1${targetQualified}`);
    const escapedFrom = escapeRegExp(from);
    const residualRe = new RegExp(
      '(?:"' + escapedFrom + '"|\x60' + escapedFrom + '\x60|\\b' + escapedFrom + ')\\s*\\.',
      "i",
    );
    if (residualRe.test(rewrittenSql.slice(rewrittenSql.indexOf("(")))) {
      const commented = rewrittenSql
        .split("\n")
        .map((line) => `-- ${line}`)
        .join("\n");
      return {
        sql: commented,
        rewritten: false,
        warning: `-- 检测到建表 DDL 中包含残余源 schema（${from}）引用（如外键/序列/索引），已注释为人工核查草稿，请调整后再执行\n`,
      };
    }
    return {
      sql: rewrittenSql,
      rewritten: true,
      warning: `-- 已将建表 schema 从 ${from} 重写为 ${to}，请核对约束与索引\n`,
    };
  }
  return {
    sql: normalized,
    rewritten: false,
    warning: `-- 请手动确认建表 DDL 的目标 schema（源：${from} -> 目标：${to}）\n`,
  };
}
