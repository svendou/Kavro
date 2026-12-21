import { discover, ident, quoteIdent, query, structure, type Target, type Page } from "./dbClient";
import { driver } from "./dbProfiles";

export function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name.replace(/[\\/:*?"<>|]/g, "_");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function inserts(p: Target, name: string, page: Page, generated: string[] = []) {
  const engine = driver(p.engine);
  function literal(v: string | null) {
    if (v === null) return "NULL";
    if (/^<BLOB \d+ bytes>$/.test(v) || v.includes("\ufffd") || v.includes("\0"))
      throw Error(name + " 存在二进制或不完整值，无法安全生成 SQL");
    if (engine !== "PostgreSQL" && engine !== "SQLite") {
      if (!/[\\\x00-\x1f]/.test(v)) return "'" + v.replaceAll("'", "''") + "'";
      const hex = Array.from(new TextEncoder().encode(v), (b) => b.toString(16).padStart(2, "0")).join("");
      return "CONVERT(X'" + hex + "' USING utf8mb4)";
    }
    return (
      (engine === "PostgreSQL" ? "E'" : "'") +
      (engine === "PostgreSQL" ? v.replaceAll("\\", "\\\\") : v).replaceAll("'", "''") +
      "'"
    );
  }
  const cols = page.columns.map((c, i) => ({ c, i })).filter(({ c }) => !generated.includes(c));
  const head =
    "INSERT INTO " +
    ident(p, name) +
    " (" +
    cols.map(({ c }) => quoteIdent(p, c)).join(", ") +
    ") " +
    (engine === "PostgreSQL" ? "OVERRIDING SYSTEM VALUE " : "") +
    "VALUES (";
  return page.rows.map((row) => head + cols.map(({ i }) => literal(row[i])).join(", ") + ");").join("\n");
}
export async function dump(p: Target, includeData: boolean, progress: (text: string) => void) {
  const engine = driver(p.engine);
  const pg = engine === "PostgreSQL",
    mysql = !pg && engine !== "SQLite";
  let bytes = 0;
  const parts: string[] = [],
    tail: string[] = [];
  const append = (s: string) => {
    bytes += new TextEncoder().encode(s).length;
    if (bytes > 64 * 1024 * 1024) throw Error("转储超过 64 MB，请分表导出");
    parts.push(s);
  };
  if (mysql) append("SET @KAVRO_FK=@@FOREIGN_KEY_CHECKS;\nSET FOREIGN_KEY_CHECKS=0;");
  if (engine === "SQLite") append("PRAGMA foreign_keys=OFF;\nBEGIN;");
  const catalog = await discover(p);
  const schemas =
    pg && !p.schema
      ? catalog.schemas!.filter((s) => s !== "information_schema" && !s.startsWith("pg_"))
      : [p.schema];
  for (const schema of schemas) {
    const target = { ...p, schema };
    if (schema) {
      append(
        "CREATE SCHEMA IF NOT EXISTS " + quoteIdent(p, schema) + ";\nSET search_path TO " + quoteIdent(p, schema) + ";",
      );
    }
    const objects = schema && !p.schema ? (await discover(target)).objects : catalog.objects;
    for (const { name, kind } of objects) {
      progress([schema, name].filter(Boolean).join("."));
      const table = ident(target, name);
      if (kind === "view") {
        const sql = pg
          ? "SELECT pg_get_viewdef('" + table.replaceAll("'", "''") + "'::regclass,true)"
          : mysql
            ? "SHOW CREATE VIEW " + table
            : "SELECT sql FROM sqlite_schema WHERE type='view' AND name='" + name.replaceAll("'", "''") + "'";
        const definition = (await query(target, sql)).rows[0]?.[mysql ? 1 : 0];
        if (!definition) throw Error("视图定义读取失败 " + name);
        tail.push(
            (schema ? "SET search_path TO " + quoteIdent(p, schema) + ";\n" : "") +
            (pg ? "CREATE VIEW " + table + " AS " : "") +
            definition.replace(/;$/, "") +
            ";",
        );
        continue;
      }
      const info = await structure(target, name, true);
      if (schema && info.foreign.length)
         tail.push("SET search_path TO " + quoteIdent(p, schema) + ";", ...info.foreign);
      if (!info.ddl) throw Error("表定义不完整 " + name);
      append(info.ddl.replace(/;$/, "") + ";");
      if (!includeData) continue;
      const generated = info.fields.rows
        .filter((r) => (pg ? r[7] : mysql ? /VIRTUAL GENERATED|STORED GENERATED/i.test(r[6] ?? "") : false))
        .map((r) => r[0]!);
      const order = info.keys.length ? " ORDER BY " + info.keys.map((k) => quoteIdent(p, k)).join(", ") : "";
      let offset = 0;
      for (;;) {
        const page = await query(target, "SELECT * FROM " + table + order, offset, 250);
        append(inserts(target, name, page, generated));
        if (!page.hasMore) break;
        if (!page.rows.length) throw Error("数据分页异常");
        offset += page.rows.length;
      }
      if (pg)
        for (const [column, , , def, , , identity] of info.fields.rows) {
          if (!identity && !def?.startsWith("nextval(")) continue;
          const col = quoteIdent(p, column!);
          append(
            "SELECT setval(pg_get_serial_sequence('" +
              table.replaceAll("'", "''") +
              "','" +
              column!.replaceAll("'", "''") +
              "'), max(" +
              col +
              "), true) FROM " +
              table +
              " HAVING max(" +
              col +
              ") IS NOT NULL;",
          );
        }
    }
  }
  for (const definition of tail) append(definition);
  if (mysql) append("SET FOREIGN_KEY_CHECKS=@KAVRO_FK;");
  if (engine === "SQLite") append("COMMIT;\nPRAGMA foreign_keys=ON;");
  download(parts.join("\n"), (p.schema || p.database || "database") + ".sql");
}
