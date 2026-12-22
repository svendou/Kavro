export type ColumnSpec = {
  type: string;
  nullable: boolean;
};

export function defaultTimestampType(engine: string): string {
  if (/postgres/i.test(engine)) return "TIMESTAMP";
  if (/sqlite/i.test(engine)) return "TEXT";
  return "DATETIME";
}

export function normalizeSchemaEngine(engine: string): string {
  if (/postgres/i.test(engine)) return "PostgreSQL";
  if (/sqlite/i.test(engine)) return "SQLite";
  return "MySQL";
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
