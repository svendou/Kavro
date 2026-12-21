import { useEffect, useState } from "react";
import { Copy, Minus, Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { discover, ident, query, quoteIdent, scope, shortTargetLabel, structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";
import { statements } from "./sqlBatch";

type ColDraft = {
  id: string;
  name: string;
  type: string;
  nullable: boolean;
  pk: boolean;
  autoInc: boolean;
  def: string;
  comment: string;
};

const TYPE_PRESETS = [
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

function newCol(name = "", type = "VARCHAR(255)"): ColDraft {
  return {
    id: crypto.randomUUID(),
    name,
    type,
    nullable: true,
    pk: false,
    autoInc: false,
    def: "",
    comment: "",
  };
}

function sqlLit(v: string, mysql: boolean) {
  return "'" + (mysql ? v.replaceAll("\\", "\\\\") : v).replaceAll("'", "''") + "'";
}

export function CreateTableModal({
  p,
  dismiss,
  created,
}: {
  p: Target;
  dismiss: () => void;
  created: (tableName: string) => Promise<void>;
}) {
  const [tableName, setTableName] = useState("");
  const [cols, setCols] = useState<ColDraft[]>([
    { id: crypto.randomUUID(), name: "id", type: "BIGINT", nullable: false, pk: true, autoInc: true, def: "", comment: "主键ID" },
    newCol("name", "VARCHAR(128)"),
    { id: crypto.randomUUID(), name: "created_at", type: "DATETIME", nullable: false, pk: false, autoInc: false, def: "CURRENT_TIMESTAMP", comment: "创建时间" },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);
  const sqlite = p.engine === "SQLite";
  const pg = eng === "PostgreSQL";
  const mysql = !sqlite && !pg;

  const previewSql = (() => {
    const tName = tableName.trim() || "new_table";
    const defs = cols
      .filter((c) => c.name.trim())
      .map((c) => {
        let typ = c.type.trim() || "VARCHAR(255)";
        if (pg && c.autoInc) typ = /BIGINT/i.test(typ) ? "BIGSERIAL" : "SERIAL";
        const parts = [quoteIdent(p, c.name.trim()), typ];
        parts.push(c.nullable && !c.pk ? "NULL" : "NOT NULL");
        if (c.autoInc && mysql) parts.push("AUTO_INCREMENT");
        if (c.autoInc && sqlite && c.pk) parts.push("PRIMARY KEY AUTOINCREMENT");
        if (c.def.trim()) {
          const d = c.def.trim();
          const isExpr = /^(NULL|TRUE|FALSE|CURRENT_TIMESTAMP(?:\(\d+\))?|CURRENT_DATE|-?\d+(\.\d+)?)$/i.test(d);
          parts.push("DEFAULT " + (isExpr ? d : sqlLit(d, mysql)));
        }
        if (mysql && c.comment.trim()) parts.push("COMMENT " + sqlLit(c.comment.trim(), true));
        return "  " + parts.join(" ");
      });
    const pks = cols.filter((c) => c.name.trim() && c.pk && !(sqlite && c.autoInc));
    if (pks.length) defs.push("  PRIMARY KEY (" + pks.map((c) => quoteIdent(p, c.name.trim())).join(", ") + ")");
    return `CREATE TABLE ${ident(p, tName)} (\n${defs.join(",\n")}\n);`;
  })();

  async function submit() {
    if (!tableName.trim()) return setError("请输入表名");
    if (!cols.some((c) => c.name.trim())) return setError("请至少定义一个字段");
    setBusy(true);
    setError("");
    try {
      await query(p, previewSql, 0, 1, true);
      await created(tableName.trim());
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="新建表" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content db-create-table">
        <label className="field">
          <span>表名</span>
          <input
            autoFocus
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
            placeholder="例如：orders"
          />
        </label>
        <div className="db-design-grid-wrap">
          <table className="db-design-grid">
            <thead>
              <tr>
                <th>字段名</th>
                <th>类型</th>
                <th>允许空</th>
                <th>主键</th>
                <th>自增</th>
                <th>默认值</th>
                {!sqlite && <th>注释</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {cols.map((c) => (
                <tr key={c.id}>
                  <td>
                    <input
                      value={c.name}
                      onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))}
                      placeholder="column_name"
                    />
                  </td>
                  <td>
                    <input
                      list="kavro-sql-types"
                      value={c.type}
                      onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, type: e.target.value } : x)))}
                    />
                  </td>
                  <td className="center">
                    <input
                      type="checkbox"
                      checked={c.nullable}
                      disabled={c.pk}
                      onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, nullable: e.target.checked } : x)))}
                    />
                  </td>
                  <td className="center">
                    <input
                      type="checkbox"
                      checked={c.pk}
                      onChange={(e) =>
                        setCols((old) =>
                          old.map((x) => (x.id === c.id ? { ...x, pk: e.target.checked, nullable: e.target.checked ? false : x.nullable } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="center">
                    <input
                      type="checkbox"
                      checked={c.autoInc}
                      onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, autoInc: e.target.checked } : x)))}
                    />
                  </td>
                  <td>
                    <input
                      value={c.def}
                      onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, def: e.target.value } : x)))}
                      placeholder="可选"
                    />
                  </td>
                  {!sqlite && (
                    <td>
                      <input
                        value={c.comment}
                        onChange={(e) => setCols((old) => old.map((x) => (x.id === c.id ? { ...x, comment: e.target.value } : x)))}
                        placeholder="备注"
                      />
                    </td>
                  )}
                  <td>
                    <IconButton label="删除字段" onClick={() => setCols((old) => old.filter((x) => x.id !== c.id))}>
                      <Minus size={13} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="kavro-sql-types">
            {TYPE_PRESETS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
        <button type="button" className="pill" onClick={() => setCols((old) => [...old, newCol()])}>
          <Plus size={13} /> 添加字段
        </button>
        <pre className="command-output db-ddl-preview">{previewSql}</pre>
        {error && <div className="warning-box" role="alert">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "创建中…" : "创建表"}
        </button>
      </footer>
    </Modal>
  );
}

export function RunSqlFileModal({
  p,
  dismiss,
  done,
}: {
  p: Target;
  dismiss: () => void;
  done: () => Promise<void>;
}) {
  const [fileName, setFileName] = useState("");
  const [batch, setBatch] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState("");
  const [error, setError] = useState("");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError("");
    setLog("");
    const text = await file.text();
    try {
      const list = statements(text, driver(p.engine));
      setBatch(list);
      setProgress(0);
    } catch (err) {
      setError(String(err));
      setBatch([]);
    }
  }

  async function runAll() {
    if (!batch.length || busy) return;
    setBusy(true);
    setError("");
    setProgress(0);
    let ok = 0;
    try {
      for (const stmt of batch) {
        await query(p, stmt, 0, 1, true);
        ok++;
        setProgress(ok);
      }
      setLog(`成功执行全部 ${ok} 条 SQL 语句`);
      await done();
    } catch (e) {
      setError(`第 ${ok + 1} / ${batch.length} 条执行失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="运行 SQL 文件" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="db-file-drop">
          <Upload size={16} />
          <span>{fileName || "点击选择本地 .sql 文件"}</span>
          <input type="file" accept=".sql,.txt" hidden onChange={(e) => void onFile(e)} />
        </label>
        {batch.length > 0 && (
          <p className="muted">
            已解析 {batch.length} 条 SQL 语句 {busy || progress > 0 ? `· 已执行 ${progress} / ${batch.length}` : ""}
          </p>
        )}
        {batch.length > 0 && (
          <pre className="command-output db-ddl-preview">
            {batch.slice(0, 5).join(";\n\n")}
            {batch.length > 5 ? `\n\n... 共 ${batch.length} 条` : ""}
          </pre>
        )}
        {log && <div className="db-ok-box">{log}</div>}
        {error && <div className="warning-box" role="alert">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
        <button type="button" className="pill primary" disabled={busy || !batch.length} onClick={() => void runAll()}>
          {busy ? `执行中 (${progress}/${batch.length})…` : "开始执行"}
        </button>
      </footer>
    </Modal>
  );
}

function parseCsv(text: string): { columns: string[]; rows: string[][] } {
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

export function ImportDataModal({
  p,
  table,
  dismiss,
  done,
}: {
  p: Target;
  table: string;
  dismiss: () => void;
  done: () => Promise<void>;
}) {
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<{ columns: string[]; rows: (string | null)[][] }>();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError("");
    setStatus("");
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".json")) {
        const json = JSON.parse(text);
        const arr = Array.isArray(json) ? json : Array.isArray(json?.rows) && Array.isArray(json?.columns) ? null : [];
        if (arr === null) {
          setParsed({ columns: json.columns, rows: json.rows });
        } else if (arr.length && typeof arr[0] === "object") {
          const cols = Array.from(new Set(arr.flatMap((o: Record<string, unknown>) => Object.keys(o))));
          const rows = arr.map((o: Record<string, unknown>) =>
            cols.map((c) => (o[c] == null ? null : typeof o[c] === "object" ? JSON.stringify(o[c]) : String(o[c]))),
          );
          setParsed({ columns: cols, rows });
        } else throw Error("JSON 格式需为对象数组或 { columns, rows }");
      } else {
        setParsed(parseCsv(text));
      }
    } catch (err) {
      setError(String(err));
      setParsed(undefined);
    }
  }

  async function runImport() {
    if (!parsed || !parsed.rows.length || busy) return;
    setBusy(true);
    setError("");
    setProgress(0);
    const mysql = driver(p.engine) !== "PostgreSQL" && p.engine !== "SQLite";
    const colList = parsed.columns.map((c) => quoteIdent(p, c)).join(", ");
    const tbl = ident(p, table);
    const chunkSize = 50;
    try {
      for (let i = 0; i < parsed.rows.length; i += chunkSize) {
        const slice = parsed.rows.slice(i, i + chunkSize);
        const values = slice
          .map(
            (r) =>
              "(" +
              parsed.columns
                .map((_, idx) => {
                  const v = r[idx];
                  return v == null || v === "NULL" ? "NULL" : sqlLit(v, mysql);
                })
                .join(", ") +
              ")",
          )
          .join(", ");
        await query(p, `INSERT INTO ${tbl} (${colList}) VALUES ${values}`, 0, 1, true);
        setProgress(Math.min(parsed.rows.length, i + slice.length));
      }
      setStatus(`成功导入 ${parsed.rows.length} 行数据到 ${table}`);
      await done();
    } catch (e) {
      setError("导入失败：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`导入数据 · ${table}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="db-file-drop">
          <Upload size={16} />
          <span>{fileName || "选择 CSV 或 JSON 文件"}</span>
          <input type="file" accept=".csv,.json,.txt" hidden onChange={(e) => void onFile(e)} />
        </label>
        {parsed && (
          <p className="muted">
            检测到 {parsed.columns.length} 列、{parsed.rows.length} 行数据
            {busy ? ` · 已导入 ${progress} / ${parsed.rows.length}` : ""}
          </p>
        )}
        {parsed && parsed.rows.length > 0 && (
          <pre className="command-output db-ddl-preview">
            {parsed.columns.join(" | ") + "\n" + parsed.rows.slice(0, 5).map((r) => r.join(" | ")).join("\n")}
          </pre>
        )}
        {status && <div className="db-ok-box">{status}</div>}
        {error && <div className="warning-box" role="alert">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={busy || !parsed?.rows.length}
          onClick={() => void runImport()}
        >
          {busy ? `导入中 (${progress}/${parsed?.rows.length ?? 0})…` : "开始导入"}
        </button>
      </footer>
    </Modal>
  );
}

export function FindInDbModal({
  p,
  tables,
  dismiss,
  openTable,
}: {
  p: Target;
  tables: string[];
  dismiss: () => void;
  openTable: (table: string, sql: string) => void;
}) {
  const [keyword, setKeyword] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [hits, setHits] = useState<{ table: string; count: number; sql: string }[]>([]);
  const [error, setError] = useState("");

  async function searchAll() {
    const q = keyword.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    setHits([]);
    setProgress(0);
    const mysql = driver(p.engine) !== "PostgreSQL" && p.engine !== "SQLite";
    const esc = (mysql ? q.replaceAll("\\", "\\\\") : q).replaceAll("'", "''");
    const found: { table: string; count: number; sql: string }[] = [];
    try {
      for (let i = 0; i < tables.length; i++) {
        const t = tables[i];
        setProgress(i + 1);
        try {
          const meta = await structure(p, t, false, false);
          const colIdx = p.engine === "SQLite" ? 1 : 0;
          const cols = meta.fields.rows.map((r) => r[colIdx]).filter((c): c is string => Boolean(c));
          if (!cols.length) continue;
          const cond = cols
            .map((c) =>
              driver(p.engine) === "PostgreSQL"
                ? `CAST(${quoteIdent(p, c)} AS TEXT) ILIKE '%${esc}%'`
                : `CAST(${quoteIdent(p, c)} AS CHAR) LIKE '%${esc}%'`,
            )
            .join(" OR ");
          const countRes = await query(p, `SELECT COUNT(*) FROM ${ident(p, t)} WHERE ${cond}`, 0, 1, false);
          const n = Number(countRes.rows[0]?.[0] ?? 0);
          if (n > 0) {
            found.push({ table: t, count: n, sql: `SELECT * FROM ${ident(p, t)} WHERE ${cond}` });
            setHits([...found]);
          }
        } catch {
          // skip unreadable table
        }
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`在数据库中查找 · ${p.database || p.name}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <form
          className="db-find-db-form"
          onSubmit={(e) => {
            e.preventDefault();
            void searchAll();
          }}
        >
          <input
            autoFocus
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="输入要全库查找的值，如订单号、用户名…"
          />
          <button type="submit" className="pill primary" disabled={busy || !keyword.trim()}>
            <Search size={14} /> {busy ? `扫描 ${progress}/${tables.length}` : "开始查找"}
          </button>
        </form>
        {error && <div className="warning-box">{error}</div>}
        <div className="db-find-db-results">
          {hits.map((h) => (
            <div key={h.table} className="db-saved-row">
              <button
                className="db-saved-item"
                onClick={() => {
                  openTable(h.table, h.sql);
                  dismiss();
                }}
              >
                <strong>{h.table}</strong>
                <code>命中 {h.count} 行 · 点击在新查询中查看</code>
              </button>
            </div>
          ))}
          {!busy && progress > 0 && !hits.length && <p className="muted">扫描了 {tables.length} 张表，未找到匹配记录</p>}
        </div>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function ProcesslistModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [rows, setRows] = useState<(string | null)[][]>([]);
  const [cols, setCols] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);

  async function loadList() {
    setBusy(true);
    setError("");
    try {
      const sql =
        eng === "PostgreSQL"
          ? "SELECT pid, usename, datname, state, left(query, 200) AS query FROM pg_stat_activity ORDER BY pid"
          : "SHOW FULL PROCESSLIST";
      const res = await query(p, sql, 0, 200, false);
      setCols(res.columns);
      setRows(res.rows);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadList();
  }, []);

  async function killProc(id: string) {
    if (!/^\d+$/.test(id)) return;
    try {
      const sql = eng === "PostgreSQL" ? `SELECT pg_terminate_backend(${id})` : `KILL ${id}`;
      await query(p, sql, 0, 1, true);
      await loadList();
    } catch (e) {
      setError("终止失败：" + String(e));
    }
  }

  return (
    <Modal title="会话进程监控 (Processlist)" dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        <div className="db-proc-bar">
          <span className="muted">共 {rows.length} 个活动会话</span>
          <button type="button" className="pill" disabled={busy} onClick={() => void loadList()}>
            <RefreshCw size={13} /> 刷新
          </button>
        </div>
        {error && <div className="warning-box">{error}</div>}
        <div className="db-design-grid-wrap">
          <table className="db-design-grid">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c}>{c}</th>
                ))}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j} title={v ?? ""}>
                      {v ?? ""}
                    </td>
                  ))}
                  <td>
                    <IconButton label="终止会话" onClick={() => r[0] && void killProc(r[0])}>
                      <Trash2 size={13} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function SchemaDiffModal({
  source,
  targets,
  dismiss,
  openSql,
}: {
  source: Target;
  targets: Target[];
  dismiss: () => void;
  openSql: (target: Target, sql: string) => void;
}) {
  const candidates = targets.filter((t) => t.engine !== "SQLite" || t.path);
  const [srcKey, setSrcKey] = useState(scope(source));
  const [dstKey, setDstKey] = useState(
    () => scope(candidates.find((t) => scope(t) !== scope(source)) ?? source),
  );
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string[]>([]);
  const [diffSql, setDiffSql] = useState("");
  const [error, setError] = useState("");

  async function loadCols(t: Target) {
    const cat = await discover(t);
    const tables = cat.objects.filter((o) => o.kind === "table").map((o) => o.name);
    const map: Record<string, Record<string, { type: string; nullable: boolean }>> = {};
    for (const tbl of tables) {
      try {
        const meta = await structure(t, tbl, false, false);
        const sqlite = t.engine === "SQLite";
        const pg = driver(t.engine) === "PostgreSQL";
        const cols: Record<string, { type: string; nullable: boolean }> = {};
        for (const r of meta.fields.rows) {
          const name = String(r[sqlite ? 1 : 0] ?? "");
          const type = String(r[sqlite ? 2 : 1] ?? "");
          const nullable = sqlite ? r[3] !== "1" : pg ? r[2] !== "t" : r[3] === "YES";
          if (name) cols[name] = { type, nullable };
        }
        map[tbl] = cols;
      } catch {
        // skip
      }
    }
    return map;
  }

  async function runCompare() {
    const src = candidates.find((t) => scope(t) === srcKey);
    const dst = candidates.find((t) => scope(t) === dstKey);
    if (!src || !dst) return;
    if (scope(src) === scope(dst)) return setError("请选择两个不同的目标数据库进行对比");
    setBusy(true);
    setError("");
    setSummary([]);
    setDiffSql("");
    try {
      const [srcMap, dstMap] = await Promise.all([loadCols(src), loadCols(dst)]);
      const notes: string[] = [];
      const sqls: string[] = [];
      const dstPg = driver(dst.engine) === "PostgreSQL";
      for (const [tbl, srcCols] of Object.entries(srcMap)) {
        if (!dstMap[tbl]) {
          notes.push(`+ 新增表：${tbl}`);
          try {
            const st = await structure(src, tbl, false, true);
            sqls.push(st.ddl.endsWith(";") ? st.ddl : st.ddl + ";");
          } catch {
            sqls.push(`-- 需要创建表 ${ident(dst, tbl)}`);
          }
          continue;
        }
        const dstCols = dstMap[tbl];
        for (const [col, spec] of Object.entries(srcCols)) {
          if (!dstCols[col]) {
            notes.push(`+ ${tbl}.${col} (${spec.type})`);
            sqls.push(
              `ALTER TABLE ${ident(dst, tbl)} ADD COLUMN ${quoteIdent(dst, col)} ${spec.type}${spec.nullable ? " NULL" : " NOT NULL"};`,
            );
          } else if (
            dstCols[col].type.toLowerCase() !== spec.type.toLowerCase() ||
            dstCols[col].nullable !== spec.nullable
          ) {
            notes.push(`~ ${tbl}.${col}: ${dstCols[col].type} -> ${spec.type}`);
            sqls.push(
              dstPg
                ? `ALTER TABLE ${ident(dst, tbl)} ALTER COLUMN ${quoteIdent(dst, col)} TYPE ${spec.type};`
                : `ALTER TABLE ${ident(dst, tbl)} MODIFY COLUMN ${quoteIdent(dst, col)} ${spec.type}${spec.nullable ? " NULL" : " NOT NULL"};`,
            );
          }
        }
        for (const col of Object.keys(dstCols)) {
          if (!srcCols[col]) {
            notes.push(`- 目标库多余字段：${tbl}.${col}`);
            sqls.push(`-- ALTER TABLE ${ident(dst, tbl)} DROP COLUMN ${quoteIdent(dst, col)};`);
          }
        }
      }
      for (const tbl of Object.keys(dstMap)) {
        if (!srcMap[tbl]) {
          notes.push(`- 目标库多余表：${tbl}`);
          sqls.push(`-- DROP TABLE ${ident(dst, tbl)};`);
        }
      }
      setSummary(notes.length ? notes : ["两个数据库表结构完全一致"]);
      setDiffSql(sqls.join("\n"));
    } catch (e) {
      setError("对比失败：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="结构对比 (Schema Diff)" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content db-proc-modal">
        <div className="db-diff-pickers">
          <SelectField
            label="源数据库 (基准)"
            value={srcKey}
            change={setSrcKey}
            options={candidates.map((t) => ({ value: scope(t), label: shortTargetLabel(t) }))}
          />
          <SelectField
            label="目标数据库 (待同步)"
            value={dstKey}
            change={setDstKey}
            options={candidates.map((t) => ({ value: scope(t), label: shortTargetLabel(t) }))}
          />
          <button type="button" className="pill primary" disabled={busy} onClick={() => void runCompare()}>
            {busy ? "对比中…" : "开始对比"}
          </button>
        </div>
        {error && <div className="warning-box">{error}</div>}
        {summary.length > 0 && (
          <div className="db-diff-summary">
            {summary.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        )}
        {diffSql && <pre className="command-output db-ddl-preview">{diffSql}</pre>}
      </div>
      <footer className="dialog-actions">
        {diffSql && (
          <>
            <button
              type="button"
              className="pill"
              onClick={() => void writeText(diffSql).catch(() => {})}
            >
              <Copy size={13} /> 复制差异 SQL
            </button>
            <button
              type="button"
              className="pill primary"
              onClick={() => {
                const dst = candidates.find((t) => scope(t) === dstKey);
                if (dst) openSql(dst, diffSql);
                dismiss();
              }}
            >
              在查询中打开
            </button>
          </>
        )}
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function ObjectInfoModal({
  p,
  table,
  dismiss,
}: {
  p: Target;
  table?: string;
  dismiss: () => void;
}) {
  const [info, setInfo] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const eng = driver(p.engine);

  useEffect(() => {
    let alive = true;
    async function loadInfo() {
      setBusy(true);
      setError("");
      try {
        const items: [string, string][] = [
          ["引擎类型", p.engine],
          ["数据库", p.database || p.path || "-"],
        ];
        if (table) items.push(["表名", table]);
        if (p.engine !== "SQLite" && eng !== "PostgreSQL" && p.database) {
          const dbEsc = p.database.replaceAll("'", "''");
          if (table) {
            const tblEsc = table.replaceAll("'", "''");
            const res = await query(
              p,
              `SELECT ENGINE, TABLE_ROWS, ROUND(DATA_LENGTH/1024, 1), ROUND(INDEX_LENGTH/1024, 1), AUTO_INCREMENT, TABLE_COLLATION, CREATE_TIME, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${dbEsc}' AND TABLE_NAME = '${tblEsc}'`,
              0,
              1,
              false,
            );
            const r = res.rows[0];
            if (r) {
              items.push(
                ["存储引擎", r[0] ?? "-"],
                ["估算行数", r[1] ?? "-"],
                ["数据大小", (r[2] ?? "0") + " KB"],
                ["索引大小", (r[3] ?? "0") + " KB"],
                ["自增当前值", r[4] ?? "-"],
                ["排序规则", r[5] ?? "-"],
                ["创建时间", r[6] ?? "-"],
                ["表注释", r[7] || "-"],
              );
            }
          } else {
            const res = await query(
              p,
              `SELECT COUNT(*), IFNULL(ROUND(SUM(DATA_LENGTH)/1024/1024, 2), 0), IFNULL(ROUND(SUM(INDEX_LENGTH)/1024/1024, 2), 0) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${dbEsc}'`,
              0,
              1,
              false,
            );
            const r = res.rows[0];
            if (r) {
              items.push(
                ["表数量", r[0] ?? "0"],
                ["总数据大小", (r[1] ?? "0") + " MB"],
                ["总索引大小", (r[2] ?? "0") + " MB"],
              );
            }
          }
        } else if (eng === "PostgreSQL" && table) {
          const tblEsc = ident(p, table).replaceAll("'", "''");
          const res = await query(
            p,
            `SELECT pg_size_pretty(pg_total_relation_size('${tblEsc}')), pg_size_pretty(pg_relation_size('${tblEsc}')), pg_size_pretty(pg_indexes_size('${tblEsc}'))`,
            0,
            1,
            false,
          );
          const r = res.rows[0];
          if (r) {
            items.push(
              ["总占用空间", r[0] ?? "-"],
              ["表数据大小", r[1] ?? "-"],
              ["索引大小", r[2] ?? "-"],
            );
          }
        }
        if (alive) setInfo(items);
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        if (alive) setBusy(false);
      }
    }
    void loadInfo();
    return () => {
      alive = false;
    };
  }, [p.id, p.database, table]);

  return (
    <Modal title={`对象信息 · ${table || p.database || p.name}`} dismiss={dismiss}>
      <div className="dialog-content">
        {busy && <p className="muted">正在读取元数据…</p>}
        {error && <div className="warning-box">{error}</div>}
        {!busy && info.length > 0 && (
          <dl className="db-info-grid">
            {info.map(([k, v]) => (
              <div key={k} className="db-info-row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill primary" onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}
