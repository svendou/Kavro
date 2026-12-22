export type TableMetaInfo = { rows?: string; comment?: string };
export type RoutineMetaItem = { name: string; kind: "ROUTINE" | "TRIGGER"; body: string };

export function buildTableMetaSql(engineDriver: string, database?: string, schema?: string): string {
  if (engineDriver === "PostgreSQL") {
    const schemaEsc = (schema || "public").replaceAll("'", "''");
    return `SELECT c.relname, c.reltuples::bigint, obj_description(c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '${schemaEsc}' AND c.relkind IN ('r','p','v')`;
  }
  const dbEsc = (database ?? "").replaceAll("'", "''");
  return `SELECT TABLE_NAME, TABLE_ROWS, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${dbEsc}'`;
}

export function parseTableMetaRows(rows: (string | null)[][]): Record<string, TableMetaInfo> {
  const map: Record<string, TableMetaInfo> = {};
  for (const r of rows) {
    if (!r[0]) continue;
    const rowCount = r[1] != null && Number(r[1]) >= 0 ? r[1] : undefined;
    map[r[0]] = { rows: rowCount, comment: r[2] || undefined };
  }
  return map;
}

export function buildRoutinesSql(
  engineDriver: string,
  database?: string,
  schema?: string,
): { routinesSql: string; triggersSql: string } | null {
  if (engineDriver === "PostgreSQL") {
    const sc = (schema || "public").replaceAll("'", "''");
    return {
      routinesSql: `SELECT routine_name, routine_definition FROM information_schema.routines WHERE specific_schema = '${sc}' ORDER BY routine_name`,
      triggersSql: `SELECT trigger_name, action_statement FROM information_schema.triggers WHERE trigger_schema = '${sc}' ORDER BY trigger_name`,
    };
  }
  if (!database) return null;
  const dbEsc = database.replaceAll("'", "''");
  return {
    routinesSql: `SELECT ROUTINE_NAME, ROUTINE_DEFINITION FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = '${dbEsc}' ORDER BY ROUTINE_NAME`,
    triggersSql: `SELECT TRIGGER_NAME, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${dbEsc}' ORDER BY TRIGGER_NAME`,
  };
}

export function parseRoutineRows(rows: (string | null)[][], kind: "ROUTINE" | "TRIGGER"): RoutineMetaItem[] {
  const items: RoutineMetaItem[] = [];
  for (const r of rows) {
    if (r[0]) items.push({ name: r[0], kind, body: r[1] || `-- ${r[0]}` });
  }
  return items;
}
