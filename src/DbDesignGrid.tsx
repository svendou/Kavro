import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, Save, Undo2 } from "lucide-react";
import { IconButton } from "./ui";
import { ident, quoteIdent, type Structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";

type RowState = {
  id: string;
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

  const ddlStatements = useMemo(() => {
    const tbl = ident(p, name);
    const stmts: string[] = [];
    for (const r of rows) {
      if (r.deleted) {
        if (r.origName) stmts.push(`ALTER TABLE ${tbl} DROP COLUMN ${quoteIdent(p, r.origName)}`);
        continue;
      }
      const colName = r.name.trim();
      const colType = r.type.trim() || "VARCHAR(255)";
      if (!colName) continue;
      if (!r.origName) {
        // New column
        const parts = [
          colType,
          r.nullable ? "NULL" : "NOT NULL",
          defaultClause(r.def, mysql).trim(),
          mysql && r.comment.trim() ? "COMMENT " + lit(r.comment.trim(), true) : "",
        ].filter(Boolean);
        stmts.push(`ALTER TABLE ${tbl} ADD COLUMN ${quoteIdent(p, colName)} ${parts.join(" ")}`);
        if (pg && r.comment.trim()) {
          stmts.push(`COMMENT ON COLUMN ${tbl}.${quoteIdent(p, colName)} IS ${lit(r.comment.trim(), false)}`);
        }
        continue;
      }
      // Existing column rename
      const renamed = colName !== r.origName;
      if (renamed) {
        stmts.push(`ALTER TABLE ${tbl} RENAME COLUMN ${quoteIdent(p, r.origName)} TO ${quoteIdent(p, colName)}`);
      }
      const changedSpec =
        colType !== r.origType ||
        r.nullable !== r.origNullable ||
        r.def !== r.origDefault ||
        (!sqlite && r.comment !== r.origComment);
      if (!changedSpec || sqlite) continue;
      if (mysql) {
        const parts = [
          colType,
          r.nullable ? "NULL" : "NOT NULL",
          defaultClause(r.def, true).trim(),
          "COMMENT " + lit(r.comment.trim(), true),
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
    }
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
