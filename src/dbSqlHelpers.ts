export function sqlLit(v: string, mysql: boolean): string {
  return "'" + (mysql ? v.replaceAll("\\", "\\\\") : v).replaceAll("'", "''") + "'";
}

export function parseCsv(text: string): { columns: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((v) => v.length > 0)) rows.push(row);
  if (!rows.length) return { columns: [], rows: [] };
  return { columns: rows[0].map((c) => c.trim()), rows: rows.slice(1) };
}

export function containsDdlStatement(sql: string): boolean {
  const stripped = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/#[^\r\n]*/g, " ")
    .replace(/'(?:''|\\'|[^'])*'/g, "''")
    .trim();
  return /^(?:CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i.test(stripped);
}
