import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Minus, Plus, Save, Undo2 } from "lucide-react";
import { IconButton, SelectField } from "./ui";
import { ident, query, quoteIdent, type Structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";

type RowState = {
  id: string;
  origIndex?: number;
  origName?: string;
  origType?: string;
  origNullable?: boolean;
  origDefault?: string;
  origComment?: string;
  name: string;
  type: string;
  nullable: boolean;
  pk: boolean;
  def: string;
  comment: string;
  deleted?: boolean;
};

const TYPES = [
  "BIGINT",
  "INT",
  "TINYINT(1)",
  "VARCHAR(255)",
  "VARCHAR(64)",
  "TEXT",
  "JSON",
  "DATETIME",
  "TIMESTAMP",
  "DECIMAL(10,2)",
  "DOUBLE",
];

function lit(v: string, mysql: boolean) {
  return "'" + (mysql ? v.replaceAll("\\", "\\\\") : v).replaceAll("'", "''") + "'";
}

function defaultClause(def: string, mysql: boolean) {
  const d = def.trim();
  if (!d) return "";
  const isExpr = /^(NULL|TRUE|FALSE|CURRENT_TIMESTAMP(?:\(\d+\))?|CURRENT_DATE|CURRENT_TIME|-?\d+(\.\d+)?)$/i.test(d);
  return " DEFAULT " + (isExpr ? d : lit(d, mysql));
}

function parseSchema(schema: Structure, p: Target): RowState[] {
  const sqlite = p.engine === "SQLite";
  const pg = driver(p.engine) === "PostgreSQL";
  return schema.fields.rows.map((r, idx) => {
    const name = String(r[sqlite ? 1 : 0] ?? "");
    const type = String(r[sqlite ? 2 : 1] ?? "");
    const nullable = sqlite ? r[3] !== "1" : pg ? r[2] !== "t" : r[3] === "YES";
    const pk = sqlite ? r[5] === "1" : pg ? schema.keys.includes(name) : r[4] === "PRI";
    const def = String(r[sqlite ? 4 : pg ? 3 : 5] ?? "");
    const comment = sqlite ? "" : String(r[pg ? 4 : 8] ?? "");
    return {
      id: `${idx}-${name}`,
      origIndex: idx,
      origName: name,
      origType: type,
      origNullable: nullable,
      origDefault: def,
      origComment: comment,
      name,
      type,
      nullable,
      pk,
      def,
      comment,
    };
  });
}

export function DbDesignGrid({
  schema,
  p,
  name,
  execute,
}: {
  schema: Structure;
  p: Target;
  name: string;
  execute: (sql: string) => Promise<void>;
}) {
  const [rows, setRows] = useState<RowState[]>(() => parseSchema(schema, p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sqlite = p.engine === "SQLite";
  const pg = driver(p.engine) === "PostgreSQL";
  const mysql = !sqlite && !pg;

  useEffect(() => {
    setRows(parseSchema(schema, p));
    setError("");
  }, [schema, p.id, p.database, name]);

  function moveRow(idx: number, delta: -1 | 1) {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= rows.length) return;
    setRows((old) => {
      const copy = old.slice();
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  }

  const ddlStatements = useMemo(() => {
    const tbl = ident(p, name);
    const stmts: string[] = [];
    const activeRows = rows.filter((r) => !r.deleted);
    rows.forEach((r) => {
      if (r.deleted) {
        if (r.origName) stmts.push(`ALTER TABLE ${tbl} DROP COLUMN ${quoteIdent(p, r.origName)}`);
        return;
      }
      const colName = r.name.trim();
      const colType = r.type.trim() || "VARCHAR(255)";
      if (!colName) return;
      const pos = activeRows.indexOf(r);
      const prevCol = pos > 0 ? activeRows[pos - 1]?.name.trim() : "";
      const moved = mysql && r.origIndex !== undefined && pos !== r.origIndex;

      if (!r.origName) {
        const parts = [
          colType,
          r.nullable ? "NULL" : "NOT NULL",
          defaultClause(r.def, mysql).trim(),
          mysql && r.comment.trim() ? "COMMENT " + lit(r.comment.trim(), true) : "",
          mysql ? (pos === 0 ? "FIRST" : prevCol ? "AFTER " + quoteIdent(p, prevCol) : "") : "",
        ].filter(Boolean);
        stmts.push(`ALTER TABLE ${tbl} ADD COLUMN ${quoteIdent(p, colName)} ${parts.join(" ")}`);
        if (pg && r.comment.trim()) {
          stmts.push(`COMMENT ON COLUMN ${tbl}.${quoteIdent(p, colName)} IS ${lit(r.comment.trim(), false)}`);
        }
        return;
      }
      const renamed = colName !== r.origName;
      if (renamed) {
        stmts.push(`ALTER TABLE ${tbl} RENAME COLUMN ${quoteIdent(p, r.origName)} TO ${quoteIdent(p, colName)}`);
      }
      const changedSpec =
        colType !== r.origType ||
        r.nullable !== r.origNullable ||
        r.def !== r.origDefault ||
        (!sqlite && r.comment !== r.origComment) ||
        moved;
      if (!changedSpec || sqlite) return;
      if (mysql) {
        const parts = [
          colType,
          r.nullable ? "NULL" : "NOT NULL",
          defaultClause(r.def, true).trim(),
          "COMMENT " + lit(r.comment.trim(), true),
          moved ? (pos === 0 ? "FIRST" : prevCol ? "AFTER " + quoteIdent(p, prevCol) : "") : "",
        ].filter(Boolean);
        stmts.push(`ALTER TABLE ${tbl} MODIFY COLUMN ${quoteIdent(p, colName)} ${parts.join(" ")}`);
      } else if (pg) {
        const alters: string[] = [];
        const qCol = quoteIdent(p, colName);
        if (colType !== r.origType) alters.push(`ALTER COLUMN ${qCol} TYPE ${colType}`);
        if (r.nullable !== r.origNullable)
          alters.push(`ALTER COLUMN ${qCol} ${r.nullable ? "DROP" : "SET"} NOT NULL`);
        if (r.def !== r.origDefault) {
          const dc = defaultClause(r.def, false).trim();
          alters.push(`ALTER COLUMN ${qCol} ${dc ? "SET " + dc : "DROP DEFAULT"}`);
        }
        if (alters.length) stmts.push(`ALTER TABLE ${tbl} ${alters.join(", ")}`);
        if (r.comment !== r.origComment) {
          stmts.push(
            `COMMENT ON COLUMN ${tbl}.${qCol} IS ${r.comment.trim() ? lit(r.comment.trim(), false) : "NULL"}`,
          );
        }
      }
    });
    return stmts;
  }, [rows, p, name, sqlite, pg, mysql]);

  async function saveDesign() {
    if (!ddlStatements.length || busy) return;
    setBusy(true);
    setError("");
    try {
      await execute(ddlStatements.join(";\n"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="db-inline-designer">
      <div className="db-designer-bar">
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() =>
            setRows((old) => [
              ...old,
              {
                id: crypto.randomUUID(),
                name: "",
                type: "VARCHAR(255)",
                nullable: true,
                pk: false,
                def: "",
                comment: "",
              },
            ])
          }
        >
          <Plus size={13} /> 添加字段
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={busy || !ddlStatements.length}
          onClick={() => void saveDesign()}
        >
          <Save size={13} /> {busy ? "保存中…" : `保存设计${ddlStatements.length ? ` (${ddlStatements.length})` : ""}`}
        </button>
        <button
          type="button"
          className="pill"
          disabled={busy || !ddlStatements.length}
          onClick={() => setRows(parseSchema(schema, p))}
        >
          <Undo2 size={13} /> 放弃改动
        </button>
      </div>
      {error && (
        <div className="warning-box" role="alert">
          {error}
        </div>
      )}
      <div className="db-design-grid-wrap db-designer-table-wrap">
        <table className="db-design-grid">
          <thead>
            <tr>
              <th>#</th>
              <th>字段名</th>
              <th>类型</th>
              <th>允许空</th>
              <th>主键</th>
              <th>默认值</th>
              {!sqlite && <th>注释</th>}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => (
              <tr key={r.id} data-deleted={r.deleted || undefined} data-new={!r.origName || undefined}>
                <td>{idx + 1}</td>
                <td>
                  <input
                    disabled={r.deleted || busy}
                    value={r.name}
                    placeholder="column_name"
                    onChange={(e) =>
                      setRows((old) => old.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))
                    }
                  />
                </td>
                <td>
                  <input
                    list="kavro-design-types"
                    disabled={r.deleted || busy || (sqlite && Boolean(r.origName))}
                    value={r.type}
                    onChange={(e) =>
                      setRows((old) => old.map((x) => (x.id === r.id ? { ...x, type: e.target.value } : x)))
                    }
                  />
                </td>
                <td className="center">
                  <input
                    type="checkbox"
                    disabled={r.deleted || busy || (sqlite && Boolean(r.origName))}
                    checked={r.nullable}
                    onChange={(e) =>
                      setRows((old) => old.map((x) => (x.id === r.id ? { ...x, nullable: e.target.checked } : x)))
                    }
                  />
                </td>
                <td className="center">{r.pk ? "🔑" : ""}</td>
                <td>
                  <input
                    disabled={r.deleted || busy || (sqlite && Boolean(r.origName))}
                    value={r.def}
                    placeholder="可选"
                    onChange={(e) =>
                      setRows((old) => old.map((x) => (x.id === r.id ? { ...x, def: e.target.value } : x)))
                    }
                  />
                </td>
                {!sqlite && (
                  <td>
                    <input
                      disabled={r.deleted || busy}
                      value={r.comment}
                      placeholder="注释"
                      onChange={(e) =>
                        setRows((old) => old.map((x) => (x.id === r.id ? { ...x, comment: e.target.value } : x)))
                      }
                    />
                  </td>
                )}
                <td>
                  <div className="db-inline-ops">
                    {mysql && (
                      <>
                        <IconButton label="上移字段" disabled={busy || idx === 0} onClick={() => moveRow(idx, -1)}>
                          <ArrowUp size={13} />
                        </IconButton>
                        <IconButton
                          label="下移字段"
                          disabled={busy || idx === rows.length - 1}
                          onClick={() => moveRow(idx, 1)}
                        >
                          <ArrowDown size={13} />
                        </IconButton>
                      </>
                    )}
                    <IconButton
                      label={r.deleted ? "撤销删除" : "删除字段"}
                      disabled={busy}
                      onClick={() =>
                        setRows((old) =>
                          r.origName
                            ? old.map((x) => (x.id === r.id ? { ...x, deleted: !x.deleted } : x))
                            : old.filter((x) => x.id !== r.id),
                        )
                      }
                    >
                      {r.deleted ? <Undo2 size={13} /> : <Minus size={13} />}
                    </IconButton>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <datalist id="kavro-design-types">
          {TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      {ddlStatements.length > 0 && (
        <div className="db-designer-sql">
          <small>待执行 DDL 预览：</small>
          <pre className="command-output">{ddlStatements.join(";\n")}</pre>
        </div>
      )}
    </div>
  );
}

type IndexDraft = {
  id: string;
  origName?: string;
  name: string;
  kind: "NORMAL" | "UNIQUE" | "FULLTEXT";
  columns: string[];
  deleted?: boolean;
};

function parseIndexes(schema: Structure, p: Target): IndexDraft[] {
  const sqlite = p.engine === "SQLite";
  const pg = driver(p.engine) === "PostgreSQL";
  const grouped = new Map<string, IndexDraft>();
  schema.indexes.rows.forEach((r, idx) => {
    if (sqlite) {
      const n = String(r[1] ?? "");
      if (!n) return;
      grouped.set(n, { id: `${idx}-${n}`, origName: n, name: n, kind: r[2] === "1" ? "UNIQUE" : "NORMAL", columns: [] });
    } else if (pg) {
      const n = String(r[0] ?? "");
      const def = String(r[1] ?? "");
      if (!n) return;
      const m = def.match(/\(([^)]+)\)/);
      const cols = m ? m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : [];
      grouped.set(n, {
        id: `${idx}-${n}`,
        origName: n,
        name: n,
        kind: /UNIQUE/i.test(def) ? "UNIQUE" : "NORMAL",
        columns: cols,
      });
    } else {
      // MySQL SHOW INDEX: [Table, Non_unique, Key_name, Seq, Column_name, ..., Index_type]
      const n = String(r[2] ?? "");
      const col = String(r[4] ?? "");
      if (!n) return;
      const existing = grouped.get(n);
      if (existing) {
        if (col) existing.columns.push(col);
      } else {
        const idxType = String(r[10] ?? "");
        const kind: IndexDraft["kind"] =
          idxType === "FULLTEXT" ? "FULLTEXT" : r[1] === "0" ? "UNIQUE" : "NORMAL";
        grouped.set(n, { id: `${idx}-${n}`, origName: n, name: n, kind, columns: col ? [col] : [] });
      }
    }
  });
  return Array.from(grouped.values());
}

export function DbIndexDesigner({
  schema,
  p,
  name,
  execute,
}: {
  schema: Structure;
  p: Target;
  name: string;
  execute: (sql: string) => Promise<void>;
}) {
  const [items, setItems] = useState<IndexDraft[]>(() => parseIndexes(schema, p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sqlite = p.engine === "SQLite";
  const pg = driver(p.engine) === "PostgreSQL";
  const mysql = !sqlite && !pg;
  const colNames = schema.fields.rows.map((r) => String(r[sqlite ? 1 : 0] ?? "")).filter(Boolean);

  useEffect(() => {
    setItems(parseIndexes(schema, p));
    setError("");
  }, [schema, p.id, p.database, name]);

  const ddls = useMemo(() => {
    const tbl = ident(p, name);
    const out: string[] = [];
    for (const it of items) {
      if (it.deleted && it.origName) {
        out.push(`DROP INDEX ${quoteIdent(p, it.origName)}${mysql ? " ON " + tbl : ""}`);
      } else if (!it.origName && !it.deleted && it.name.trim() && it.columns.length) {
        const prefix = it.kind === "UNIQUE" ? "UNIQUE " : it.kind === "FULLTEXT" && mysql ? "FULLTEXT " : "";
        const cols = it.columns.map((c) => quoteIdent(p, c)).join(", ");
        out.push(`CREATE ${prefix}INDEX ${quoteIdent(p, it.name.trim())} ON ${tbl} (${cols})`);
      }
    }
    return out;
  }, [items, p, name, mysql]);

  async function save() {
    if (!ddls.length || busy) return;
    setBusy(true);
    setError("");
    try {
      await execute(ddls.join(";\n"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="db-inline-designer">
      <div className="db-designer-bar">
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() =>
            setItems((old) => [
              ...old,
              { id: crypto.randomUUID(), name: `idx_${name}_${old.length + 1}`, kind: "NORMAL", columns: colNames.slice(0, 1) },
            ])
          }
        >
          <Plus size={13} /> 添加索引
        </button>
        <button type="button" className="pill primary" disabled={busy || !ddls.length} onClick={() => void save()}>
          <Save size={13} /> {busy ? "保存中…" : `保存索引${ddls.length ? ` (${ddls.length})` : ""}`}
        </button>
        <button
          type="button"
          className="pill"
          disabled={busy || !ddls.length}
          onClick={() => setItems(parseIndexes(schema, p))}
        >
          <Undo2 size={13} /> 放弃改动
        </button>
      </div>
      {error && <div className="warning-box">{error}</div>}
      <div className="db-design-grid-wrap db-designer-table-wrap">
        <table className="db-design-grid">
          <thead>
            <tr>
              <th>索引名</th>
              <th>类型</th>
              <th>包含字段</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} data-deleted={it.deleted || undefined} data-new={!it.origName || undefined}>
                <td>
                  <input
                    disabled={Boolean(it.origName) || busy}
                    value={it.name}
                    onChange={(e) =>
                      setItems((old) => old.map((x) => (x.id === it.id ? { ...x, name: e.target.value } : x)))
                    }
                  />
                </td>
                <td>
                  {it.origName ? (
                    <span>{it.kind}</span>
                  ) : (
                    <SelectField
                      label="索引类型"
                      value={it.kind}
                      change={(v) =>
                        setItems((old) =>
                          old.map((x) => (x.id === it.id ? { ...x, kind: v as IndexDraft["kind"] } : x)),
                        )
                      }
                      options={[
                        { value: "NORMAL", label: "NORMAL" },
                        { value: "UNIQUE", label: "UNIQUE" },
                        ...(mysql ? [{ value: "FULLTEXT", label: "FULLTEXT" }] : []),
                      ]}
                    />
                  )}
                </td>
                <td>
                  {it.origName ? (
                    <span>{it.columns.join(", ") || "-"}</span>
                  ) : (
                    <div className="db-idx-cols">
                      {colNames.map((col) => (
                        <label key={col} className="checkbox">
                          <input
                            type="checkbox"
                            checked={it.columns.includes(col)}
                            onChange={(e) =>
                              setItems((old) =>
                                old.map((x) =>
                                  x.id === it.id
                                    ? {
                                        ...x,
                                        columns: e.target.checked
                                          ? [...x.columns, col]
                                          : x.columns.filter((c) => c !== col),
                                      }
                                    : x,
                                ),
                              )
                            }
                          />
                          <span>{col}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  {it.origName !== "PRIMARY" && (
                    <IconButton
                      label={it.deleted ? "撤销删除" : "删除索引"}
                      disabled={busy}
                      onClick={() =>
                        setItems((old) =>
                          it.origName
                            ? old.map((x) => (x.id === it.id ? { ...x, deleted: !x.deleted } : x))
                            : old.filter((x) => x.id !== it.id),
                        )
                      }
                    >
                      {it.deleted ? <Undo2 size={13} /> : <Minus size={13} />}
                    </IconButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ddls.length > 0 && (
        <div className="db-designer-sql">
          <small>待执行索引 DDL 预览：</small>
          <pre className="command-output">{ddls.join(";\n")}</pre>
        </div>
      )}
    </div>
  );
}

export function DbTableOptions({
  p,
  name,
  execute,
}: {
  p: Target;
  name: string;
  execute: (sql: string) => Promise<void>;
}) {
  const [engine, setEngine] = useState("");
  const [collation, setCollation] = useState("");
  const [autoInc, setAutoInc] = useState("");
  const [comment, setComment] = useState("");
  const [orig, setOrig] = useState({ engine: "", collation: "", autoInc: "", comment: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);
  const mysql = p.engine !== "SQLite" && eng !== "PostgreSQL";

  useEffect(() => {
    if (!mysql || !p.database) return;
    let alive = true;
    const dbEsc = p.database.replaceAll("'", "''");
    const tblEsc = name.replaceAll("'", "''");
    void query(
      p,
      `SELECT ENGINE, TABLE_COLLATION, IFNULL(AUTO_INCREMENT, ''), IFNULL(TABLE_COMMENT, '') FROM information_schema.TABLES WHERE TABLE_SCHEMA='${dbEsc}' AND TABLE_NAME='${tblEsc}'`,
      0,
      1,
      false,
    )
      .then((res) => {
        if (!alive || !res.rows[0]) return;
        const [e, c, a, m] = res.rows[0].map((v) => v ?? "");
        setEngine(e);
        setCollation(c);
        setAutoInc(a);
        setComment(m);
        setOrig({ engine: e, collation: c, autoInc: a, comment: m });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [p.id, p.database, name, mysql]);

  const ddl = useMemo(() => {
    const tbl = ident(p, name);
    if (!mysql) {
      if (eng === "PostgreSQL" && comment !== orig.comment) {
        return `COMMENT ON TABLE ${tbl} IS ${comment ? lit(comment, false) : "NULL"}`;
      }
      return "";
    }
    const parts: string[] = [];
    if (engine && engine !== orig.engine) parts.push(`ENGINE = ${engine}`);
    if (collation && collation !== orig.collation) parts.push(`COLLATE = ${collation}`);
    if (autoInc && autoInc !== orig.autoInc && /^\d+$/.test(autoInc)) parts.push(`AUTO_INCREMENT = ${autoInc}`);
    if (comment !== orig.comment) parts.push(`COMMENT = ${lit(comment, true)}`);
    return parts.length ? `ALTER TABLE ${tbl} ${parts.join(", ")}` : "";
  }, [p, name, mysql, eng, engine, collation, autoInc, comment, orig]);

  return (
    <div className="db-inline-designer">
      <div className="db-options-card">
        <div className="db-options-form">
          {mysql && (
            <>
              <label className="field">
                <span>存储引擎</span>
                <input value={engine} onChange={(e) => setEngine(e.target.value)} placeholder="InnoDB" />
              </label>
              <label className="field">
                <span>排序规则</span>
                <input value={collation} onChange={(e) => setCollation(e.target.value)} placeholder="utf8mb4_unicode_ci" />
              </label>
              <label className="field">
                <span>自增起始值 (AUTO_INCREMENT)</span>
                <input value={autoInc} onChange={(e) => setAutoInc(e.target.value)} placeholder="可选" />
              </label>
            </>
          )}
          <label className="field db-options-full">
            <span>表注释</span>
            <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="表说明" />
          </label>
        </div>
        {error && <div className="warning-box">{error}</div>}
        {ddl && <pre className="command-output">{ddl}</pre>}
        <div className="db-options-actions">
          <button
            type="button"
            className={"pill" + (ddl ? " primary" : "")}
            disabled={busy || !ddl}
            onClick={async () => {
              if (!ddl) return;
              setBusy(true);
              setError("");
              try {
                await execute(ddl);
                setOrig({ engine, collation, autoInc, comment });
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Save size={13} /> {busy ? "保存中…" : ddl ? "保存表选项" : "暂无变更"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DbForeignKeys({
  p,
  name,
  execute,
}: {
  p: Target;
  name: string;
  execute: (sql: string) => Promise<void>;
}) {
  const [fks, setFks] = useState<{ name: string; col: string; refTable: string; refCol: string }[]>([]);
  const [newFk, setNewFk] = useState({ name: "", col: "", refTable: "", refCol: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);
  const mysql = p.engine !== "SQLite" && eng !== "PostgreSQL";

  async function loadFks() {
    if (!mysql || !p.database) return;
    try {
      const dbEsc = p.database.replaceAll("'", "''");
      const tblEsc = name.replaceAll("'", "''");
      const res = await query(
        p,
        `SELECT CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA='${dbEsc}' AND TABLE_NAME='${tblEsc}' AND REFERENCED_TABLE_NAME IS NOT NULL`,
        0,
        200,
        false,
      );
      setFks(
        res.rows.map((r) => ({
          name: r[0] ?? "",
          col: r[1] ?? "",
          refTable: r[2] ?? "",
          refCol: r[3] ?? "",
        })),
      );
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadFks();
  }, [p.id, p.database, name]);

  return (
    <div className="db-inline-designer">
      {error && <div className="warning-box">{error}</div>}
      <div className="db-design-grid-wrap">
        <table className="db-design-grid">
          <thead>
            <tr>
              <th>外键名</th>
              <th>当前字段</th>
              <th>引用表</th>
              <th>引用字段</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {fks.map((fk) => (
              <tr key={fk.name + fk.col}>
                <td>{fk.name}</td>
                <td>{fk.col}</td>
                <td>{fk.refTable}</td>
                <td>{fk.refCol}</td>
                <td>
                  <IconButton
                    label="删除外键"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await execute(`ALTER TABLE ${ident(p, name)} DROP FOREIGN KEY ${quoteIdent(p, fk.name)}`);
                        await loadFks();
                      } catch (e) {
                        setError(String(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Minus size={13} />
                  </IconButton>
                </td>
              </tr>
            ))}
            {!fks.length && (
              <tr>
                <td colSpan={5} className="muted">
                  暂无外键约束
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {mysql && (
        <div className="db-fk-add">
          <input
            placeholder="外键名 (fk_...)"
            value={newFk.name}
            onChange={(e) => setNewFk((o) => ({ ...o, name: e.target.value }))}
          />
          <input
            placeholder="当前字段"
            value={newFk.col}
            onChange={(e) => setNewFk((o) => ({ ...o, col: e.target.value }))}
          />
          <input
            placeholder="引用表"
            value={newFk.refTable}
            onChange={(e) => setNewFk((o) => ({ ...o, refTable: e.target.value }))}
          />
          <input
            placeholder="引用字段"
            value={newFk.refCol}
            onChange={(e) => setNewFk((o) => ({ ...o, refCol: e.target.value }))}
          />
          <button
            type="button"
            className="pill primary"
            disabled={busy || !newFk.name || !newFk.col || !newFk.refTable || !newFk.refCol}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await execute(
                  `ALTER TABLE ${ident(p, name)} ADD CONSTRAINT ${quoteIdent(p, newFk.name)} FOREIGN KEY (${quoteIdent(p, newFk.col)}) REFERENCES ${ident(p, newFk.refTable)} (${quoteIdent(p, newFk.refCol)})`,
                );
                setNewFk({ name: "", col: "", refTable: "", refCol: "" });
                await loadFks();
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Plus size={13} /> 添加外键
          </button>
        </div>
      )}
    </div>
  );
}
