import { request } from "./data";
import { driver } from "./dbProfiles";
import { caption, previewOnly, type Credentials, type RemotePage } from "./DatabaseConnect";
export type Target = Credentials & { schema?: string };
export const targetLabel = (p: Target) =>
  [
    caption(p),
    p.engine === "SQLite"
      ? p.path
      : (p.user ? p.user + "@" : "") + p.host + ":" + p.port,
    p.database,
    p.schema,
  ]
    .filter(Boolean)
    .join(" / ");
export const shortTargetLabel = (p: Target) =>
  p.engine === "SQLite"
    ? caption(p)
    : [caption(p), p.database, p.schema].filter(Boolean).join(" / ");
export type Page = RemotePage & { affected?: number };
export type Catalog = {
  path: string;
  objects: { name: string; kind: string }[];
  databases?: string[];
  schemas?: string[];
};
export const scope = (p: Pick<Target, "id" | "database" | "schema">) =>
  JSON.stringify([p.id, p.database, p.schema ?? ""]);
export const wire = (p: Target) => ({ ...p, engine: driver(p.engine) });
export function quoteIdent(p: Pick<Target, "engine">, name: string) {
  const engine = driver(p.engine);
  const q = ["PostgreSQL", "SQLite"].includes(engine) ? '"' : String.fromCharCode(96);
  return q + name.replaceAll(q, q + q) + q;
}
export function ident(p: Target, name: string) {
  const table = quoteIdent(p, name);
  const engine = driver(p.engine);
  return engine === "PostgreSQL" && p.schema
    ? quoteIdent(p, p.schema) + "." + table
    : table;
}
const TRANSIENT_NET_ERR =
  /connection (?:closed|reset|lost|refused|aborted)|broken pipe|unexpected eof|eof|timed out|gone away|server has gone/i;

export function cancelDbQuery(requestId: string): Promise<boolean> {
  if (!requestId) return Promise.resolve(false);
  return request<boolean>("cancel_db_query", { requestId }).catch(() => false);
}

export async function query(
  p: Target,
  sql: string,
  offset = 0,
  size = 100,
  write = false,
  object?: string,
  catalog = false,
  requestId?: string,
): Promise<Page> {
  const exec = () =>
    p.engine === "SQLite"
      ? request<Page>("database_query", {
          request: { path: p.path, readOnly: !write },
          sql,
          offset,
          limit: size,
          ...(requestId && !write ? { requestId } : {}),
        })
      : request<Page>(write ? "remote_execute" : "remote_read", {
          profile: wire(p),
          sql,
          offset,
          pageSize: size,
          object,
          catalog,
          ...(requestId && !write ? { requestId } : {}),
        });
  try {
    return await exec();
  } catch (e) {
    if (!write && p.engine !== "SQLite" && TRANSIENT_NET_ERR.test(String(e))) {
      await new Promise((r) => setTimeout(r, 250));
      return await exec();
    }
    throw e;
  }
}
export async function discover(p: Target, requestId?: string): Promise<Catalog> {
  if (p.engine === "SQLite")
    return request("database_inspect", { request: { path: p.path, readOnly: true }, ...(requestId ? { requestId } : {}) });
  const path = caption(p),
    engine = driver(p.engine);
  if (engine === "PostgreSQL" && !p.schema) {
    const names = await query(
      p,
      "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT LIKE 'pg_toast%' ORDER BY 1",
      0,
      1000,
      false,
      undefined,
      true,
      requestId,
    );
    return { path, objects: [], schemas: names.rows.map(([s]) => s!) };
  }
  const root = !p.database && ["MySQL", "TiDB", "MariaDB", "MongoDB"].includes(engine);
  if (root && p.databases.length) {
    await query(p, engine === "MongoDB" ? "" : "SELECT 1", 0, 100, false, undefined, true, requestId);
    return { path, objects: [], databases: p.databases };
  }
  if (previewOnly(engine)) {
    const names = (await query(p, "", 0, 500, false, undefined, true, requestId)).rows.flatMap(([name]) => (name === null ? [] : [name]));
    return root
      ? { path, objects: [], databases: names }
      : { path, objects: names.map((name) => ({ name, kind: "table" })) };
  }
  const mysqlLike = ["MySQL", "TiDB", "MariaDB"].includes(engine);
  const sql = root
    ? mysqlLike
      ? "SELECT CAST(schema_name AS CHAR) AS schema_name FROM information_schema.schemata ORDER BY schema_name"
      : "SELECT schema_name FROM information_schema.schemata"
    : mysqlLike
      ? "SELECT CAST(table_name AS CHAR) AS table_name, CAST(table_type AS CHAR) AS table_type FROM information_schema.tables WHERE table_schema = DATABASE()"
      : "SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = " +
        (engine === "PostgreSQL" ? (p.schema ? "'" + p.schema.replaceAll("'", "''") + "'" : "current_schema()") : "DATABASE()");
  const rows: Page["rows"] = [];
  for (;;) {
    if (rows.length >= 10000) throw Error("对象数量超过 10000，已停止加载");
    const result = await query(p, sql, rows.length, 500, false, undefined, true, requestId);
    rows.push(...result.rows);
    if (!result.hasMore || !result.rows.length) break;
  }
  return root
    ? { path, objects: [], databases: rows.map(([n]) => n!) }
    : { path, objects: rows.map(([name, t]) => ({ name: name!, kind: t === "VIEW" ? "view" : "table" })) };
}
export type Structure = { fields: Page; indexes: Page; ddl: string; keys: string[]; foreign: string[] };
export async function tableColumns(p: Target, name: string, requestId?: string): Promise<Page> {
  const table = ident(p, name);
  const local = p.engine === "SQLite",
    pg = driver(p.engine) === "PostgreSQL",
    text = "'" + name.replaceAll("'", "''") + "'";
  const fields = await query(
    p,
    local
      ? "PRAGMA table_xinfo(" + table + ")"
      : pg
        ? "SELECT a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid),col_description(a.attrelid,a.attnum),EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=a.attrelid AND i.indisprimary AND a.attnum=ANY(i.indkey)),a.attidentity::text,a.attgenerated::text FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid='" +
          table.replaceAll("'", "''") +
          "'::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum"
        : "SHOW FULL COLUMNS FROM " + table,
    0,
    1000,
    false,
    undefined,
    false,
    requestId,
  );
  if (fields.hasMore) throw Error("元数据超出读取上限，已停止生成结构");
  return fields;
}
export async function structure(p: Target, name: string, defer = false, withDdl = true, requestId?: string): Promise<Structure> {
  const table = ident(p, name);
  const local = p.engine === "SQLite",
    pg = driver(p.engine) === "PostgreSQL";
  if (name.includes("\\") || name.includes("\0")) throw Error("不支持的表名");
  const text = "'" + name.replaceAll("'", "''") + "'";
  const fields = await query(
    p,
    local
      ? "PRAGMA table_info(" + table + ")"
      : pg
        ? "SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS required, pg_get_expr(d.adbin,d.adrelid) AS default_value, col_description(a.attrelid,a.attnum) AS comment, EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid=a.attrelid AND i.indisprimary AND a.attnum=ANY(i.indkey)) AS pk, a.attidentity, a.attgenerated FROM pg_attribute a LEFT JOIN pg_attrdef d ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE a.attrelid='" +
          table.replaceAll("'", "''") +
          "'::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum"
        : "SHOW FULL COLUMNS FROM " + table,
    0,
    1000,
    false,
    undefined,
    false,
    requestId,
  );
  const indexes = await query(
    p,
    local
      ? "PRAGMA index_list(" + table + ")"
      : pg
        ? "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname=" + (p.schema ? "'" + p.schema.replaceAll("'", "''") + "'" : "current_schema()") + " AND tablename=" + text
        : "SHOW INDEX FROM " + table,
    0,
    1000,
    false,
    undefined,
    false,
    requestId,
  );
  const keys = fields.rows
    .filter((r) => (local ? Number(r[5]) > 0 : pg ? r[5] === "t" : r[4] === "PRI"))
    .map((r) => r[local ? 1 : 0]!);
  if (fields.hasMore || indexes.hasMore) throw Error("元数据超出读取上限，已停止生成结构");
  let ddl = "";
  const foreign: string[] = [];
  if (pg && withDdl) {
    const relation = "'" + table.replaceAll("'", "''") + "'::regclass";
    const constraints = await query(
      p,
      "SELECT conname, pg_get_constraintdef(oid), contype FROM pg_constraint WHERE conrelid=" +
        relation +
        " AND contype IN ('p','f','u','c','x') ORDER BY conname",
      0,
      1000,
      false,
      undefined,
      false,
      requestId,
    );
    if (constraints.hasMore) throw Error("约束过多");
    const parts = fields.rows.map(([n, t, required, d, , , identity, generated]) => {
      const serial = d?.startsWith("nextval(") && ["integer", "bigint", "smallint"].includes(t ?? "");
      if (serial)
        return (
           quoteIdent(p, n!) +
          " " +
          (t === "integer" ? "serial" : t === "bigint" ? "bigserial" : "smallserial") +
          (required === "t" ? " NOT NULL" : "")
        );
      const expr = identity
        ? " GENERATED " + (identity === "a" ? "ALWAYS" : "BY DEFAULT") + " AS IDENTITY"
        : generated
          ? " GENERATED ALWAYS AS (" + d + ") " + (generated === "s" ? "STORED" : "VIRTUAL")
          : d
            ? " DEFAULT " + d
            : "";
      return quoteIdent(p, n!) + " " + t + expr + (required === "t" ? " NOT NULL" : "");
    });
    for (const [key, definition, kind] of constraints.rows) {
      const clause = "CONSTRAINT " + quoteIdent(p, key!) + " " + definition;
      if (defer && kind === "f") foreign.push("ALTER TABLE " + table + " ADD " + clause + ";");
      else parts.push(clause);
    }
    ddl = "CREATE TABLE " + table + " (\n  " + parts.join(",\n  ") + "\n);";
    for (const [idx, definition] of indexes.rows)
      if (!constraints.rows.some(([key]) => key === idx)) ddl += "\n" + definition + ";";
    for (const [col, , , , comment] of fields.rows)
      if (comment)
        ddl +=
          "\nCOMMENT ON COLUMN " +
          table +
          "." +
          quoteIdent(p, col!) +
          " IS '" +
          comment.replaceAll("'", "''") +
          "';";
  } else if (local && withDdl) {
    const definitions = await query(
      p,
      "SELECT sql FROM sqlite_schema WHERE tbl_name=" +
        text +
        " AND sql IS NOT NULL ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END",
      0,
      1000,
      false,
      undefined,
      false,
      requestId,
    );
    ddl = definitions.rows.map(([definition]) => definition + ";").join("\n");
  } else if (withDdl) ddl = (await query(p, "SHOW CREATE TABLE " + table, 0, 100, false, undefined, false, requestId)).rows[0]?.[1] ?? "";
  if (!keys.length) {
    if (local) {
      const unique = indexes.rows.find((r) => r[2] === "1" && r[4] === "0");
      if (unique) {
        const parts = await query(p, "PRAGMA index_info(" + quoteIdent(p, unique[1]!) + ")", 0, 1000, false, undefined, false, requestId);
        if (parts.rows.every((r) => r[2] && fields.rows.some((f) => f[1] === r[2] && f[3] === "1")))
          keys.push(...parts.rows.map((r) => r[2]!));
      }
    } else if (pg) {
      const unique = await query(
        p,
        "SELECT a.attname FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) WHERE c.oid=(SELECT oid FROM pg_constraint WHERE contype='u' AND conrelid='" +
          table.replaceAll("'", "''") +
          "'::regclass ORDER BY oid LIMIT 1)",
        0,
        1000,
        false,
        undefined,
        false,
        requestId,
      );
      if (unique.rows.every((r) => fields.rows.some((f) => f[0] === r[0] && f[2] === "t")))
        keys.push(...unique.rows.map((r) => r[0]!));
    } else {
      const unique = indexes.rows.find((r) => r[1] === "0");
      const parts = indexes.rows.filter((r) => r[2] === unique?.[2]);
      if (unique && !indexes.hasMore && parts.every((r) => r[4] && r[9] !== "YES"))
        keys.push(...parts.map((r) => r[4]!));
    }
  }
  return { fields, indexes, keys, ddl, foreign };
}
