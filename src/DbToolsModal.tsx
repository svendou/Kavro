import { useEffect, useState } from "react";
import { Copy, Download, Minus, Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { discover, ident, query, quoteIdent, scope, shortTargetLabel, structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";
import { statements } from "./sqlBatch";
import { download } from "./dbDump";
import { generateDataDictionary, generateMockValue, type DictTable } from "./dbExtraUtils";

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
  const [tab, setTab] = useState<"proc" | "locks" | "status">("proc");
  const [rows, setRows] = useState<(string | null)[][]>([]);
  const [cols, setCols] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);

  async function loadList(nextTab = tab) {
    setBusy(true);
    setError("");
    try {
      let sql = "";
      if (nextTab === "proc") {
        sql =
          eng === "PostgreSQL"
            ? "SELECT pid, usename, datname, state, left(query, 200) AS query FROM pg_stat_activity ORDER BY pid"
            : "SHOW FULL PROCESSLIST";
      } else if (nextTab === "locks") {
        sql =
          eng === "PostgreSQL"
            ? "SELECT pid, mode, granted, relation::regclass AS relation FROM pg_locks WHERE NOT granted LIMIT 100"
            : "SELECT trx_id, trx_state, trx_started, trx_mysql_thread_id, left(trx_query, 180) AS trx_query FROM information_schema.INNODB_TRX ORDER BY trx_started";
      } else {
        sql =
          eng === "PostgreSQL"
            ? "SELECT name, setting, unit FROM pg_settings WHERE name IN ('max_connections','shared_buffers','work_mem','server_version')"
            : "SHOW GLOBAL STATUS WHERE Variable_name IN ('Uptime','Threads_connected','Threads_running','Questions','Slow_queries','Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads')";
      }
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
    void loadList(tab);
  }, [tab]);

  async function killProc(id: string) {
    if (!/^\d+$/.test(id)) return;
    try {
      const sql = eng === "PostgreSQL" ? `SELECT pg_terminate_backend(${id})` : `KILL ${id}`;
      await query(p, sql, 0, 1, true);
      await loadList("proc");
    } catch (e) {
      setError("终止失败：" + String(e));
    }
  }

  return (
    <Modal title="会话与服务器监控" dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        <div className="db-proc-bar">
          <div className="db-proc-tabs">
            {(
              [
                ["proc", "活动会话"],
                ["locks", "事务与锁"],
                ["status", "核心状态"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={"pill" + (tab === k ? " primary" : "")}
                onClick={() => setTab(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="pill" disabled={busy} onClick={() => void loadList(tab)}>
            <RefreshCw size={13} /> 刷新 ({rows.length})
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
                {tab === "proc" && <th>操作</th>}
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
                  {tab === "proc" && (
                    <td>
                      <IconButton label="终止会话" onClick={() => r[0] && void killProc(r[0])}>
                        <Trash2 size={13} />
                      </IconButton>
                    </td>
                  )}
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

export function CopyTableModal({
  p,
  table,
  dismiss,
  done,
}: {
  p: Target;
  table: string;
  dismiss: () => void;
  done: (newTable: string) => Promise<void>;
}) {
  const [newName, setNewName] = useState(table + "_copy");
  const [withData, setWithData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eng = driver(p.engine);

  async function submit() {
    const target = newName.trim();
    if (!target) return setError("请输入新表名");
    setBusy(true);
    setError("");
    try {
      const src = ident(p, table);
      const dst = ident(p, target);
      if (p.engine === "SQLite") {
        await query(p, `CREATE TABLE ${dst} AS SELECT * FROM ${src}${withData ? "" : " WHERE 1=0"}`, 0, 1, true);
      } else if (eng === "PostgreSQL") {
        await query(p, `CREATE TABLE ${dst} (LIKE ${src} INCLUDING ALL)`, 0, 1, true);
        if (withData) await query(p, `INSERT INTO ${dst} SELECT * FROM ${src}`, 0, 1, true);
      } else {
        await query(p, `CREATE TABLE ${dst} LIKE ${src}`, 0, 1, true);
        if (withData) await query(p, `INSERT INTO ${dst} SELECT * FROM ${src}`, 0, 1, true);
      }
      await done(target);
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`复制表 · ${table}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="field">
          <span>新表名</span>
          <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />
          <span>同时复制表数据</span>
        </label>
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "复制中…" : "确认复制"}
        </button>
      </footer>
    </Modal>
  );
}

export function DataTransferModal({
  source,
  table,
  targets,
  dismiss,
  done,
}: {
  source: Target;
  table: string;
  targets: Target[];
  dismiss: () => void;
  done: (dst: Target) => Promise<void>;
}) {
  const candidates = targets.filter((t) => scope(t) !== scope(source));
  const [dstKey, setDstKey] = useState(() => (candidates[0] ? scope(candidates[0]) : ""));
  const [targetTable, setTargetTable] = useState(table);
  const [createIfMissing, setCreateIfMissing] = useState(true);
  const [copyData, setCopyData] = useState(true);
  const [truncateFirst, setTruncateFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");

  async function runTransfer() {
    const dst = candidates.find((t) => scope(t) === dstKey);
    if (!dst || !targetTable.trim()) return setError("请选择目标数据库和表名");
    setBusy(true);
    setError("");
    setProgress("读取源表结构…");
    try {
      if (createIfMissing) {
        const meta = await structure(source, table, false, true);
        let ddl = meta.ddl;
        if (targetTable.trim() !== table) {
          ddl = ddl.replace(new RegExp(`([\`"\\[]?)${table.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([\`"\\]]?)`), `$1${targetTable.trim()}$2`);
        }
        ddl = ddl.replace(/^CREATE TABLE\s+/i, "CREATE TABLE IF NOT EXISTS ");
        await query(dst, ddl, 0, 1, true);
      }
      if (truncateFirst) {
        setProgress("清空目标表…");
        await query(
          dst,
          (dst.engine === "SQLite" ? "DELETE FROM " : "TRUNCATE TABLE ") + ident(dst, targetTable.trim()),
          0,
          1,
          true,
        );
      }
      if (copyData) {
        const mysqlDst = driver(dst.engine) !== "PostgreSQL" && dst.engine !== "SQLite";
        let offset = 0;
        let total = 0;
        const pageSize = 200;
        for (;;) {
          const batch = await query(source, `SELECT * FROM ${ident(source, table)}`, offset, pageSize, false);
          if (!batch.rows.length) break;
          const colList = batch.columns.map((c) => quoteIdent(dst, c)).join(", ");
          for (let i = 0; i < batch.rows.length; i += 50) {
            const slice = batch.rows.slice(i, i + 50);
            const vals = slice
              .map(
                (r) =>
                  "(" +
                  r
                    .map((v) => (v == null ? "NULL" : sqlLit(v, mysqlDst)))
                    .join(", ") +
                  ")",
              )
              .join(", ");
            await query(dst, `INSERT INTO ${ident(dst, targetTable.trim())} (${colList}) VALUES ${vals}`, 0, 1, true);
          }
          total += batch.rows.length;
          setProgress(`已传输 ${total} 行…`);
          if (!batch.hasMore) break;
          offset += batch.rows.length;
        }
        setProgress(`传输完成，共 ${total} 行`);
      } else {
        setProgress("表结构传输完成");
      }
      await done(dst);
    } catch (e) {
      setError("传输失败：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`数据传输 · ${table}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <p className="muted">源表：{shortTargetLabel(source)} / {table}</p>
        {candidates.length ? (
          <>
            <SelectField
              label="目标数据库"
              value={dstKey}
              change={setDstKey}
              options={candidates.map((t) => ({ value: scope(t), label: shortTargetLabel(t) }))}
            />
            <label className="field">
              <span>目标表名</span>
              <input value={targetTable} onChange={(e) => setTargetTable(e.target.value)} />
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={createIfMissing} onChange={(e) => setCreateIfMissing(e.target.checked)} />
              <span>目标表不存在时自动创建</span>
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={copyData} onChange={(e) => setCopyData(e.target.checked)} />
              <span>复制表数据</span>
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={truncateFirst} onChange={(e) => setTruncateFirst(e.target.checked)} />
              <span>写入前清空目标表</span>
            </label>
          </>
        ) : (
          <div className="warning-box">请先连接至少两个数据库后再使用跨库数据传输</div>
        )}
        {progress && <div className="db-ok-box">{progress}</div>}
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={busy || !candidates.length}
          onClick={() => void runTransfer()}
        >
          {busy ? "传输中…" : "开始传输"}
        </button>
      </footer>
    </Modal>
  );
}

export function CreateDatabaseModal({
  p,
  dismiss,
  created,
}: {
  p: Target;
  dismiss: () => void;
  created: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [charset, setCharset] = useState("utf8mb4");
  const [collation, setCollation] = useState("utf8mb4_unicode_ci");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pg = driver(p.engine) === "PostgreSQL";

  async function submit() {
    if (!name.trim()) return setError("请输入数据库名称");
    setBusy(true);
    setError("");
    try {
      const sql = pg
        ? `CREATE DATABASE ${quoteIdent(p, name.trim())}`
        : `CREATE DATABASE ${quoteIdent(p, name.trim())} CHARACTER SET ${charset || "utf8mb4"} COLLATE ${collation || "utf8mb4_unicode_ci"}`;
      await query(p, sql, 0, 1, true);
      await created();
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="新建数据库" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="field">
          <span>数据库名</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：app_dev" />
        </label>
        {!pg && (
          <>
            <label className="field">
              <span>字符集</span>
              <input value={charset} onChange={(e) => setCharset(e.target.value)} />
            </label>
            <label className="field">
              <span>排序规则</span>
              <input value={collation} onChange={(e) => setCollation(e.target.value)} />
            </label>
          </>
        )}
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "创建中…" : "创建"}
        </button>
      </footer>
    </Modal>
  );
}

export function DataDictionaryModal({
  p,
  tables,
  dismiss,
}: {
  p: Target;
  tables: string[];
  dismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [format, setFormat] = useState<"md" | "html">("md");
  const [error, setError] = useState("");

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    setProgress(0);
    const sqlite = p.engine === "SQLite";
    const pg = driver(p.engine) === "PostgreSQL";
    const collected: DictTable[] = [];
    try {
      for (let i = 0; i < tables.length; i++) {
        const tbl = tables[i];
        setProgress(i + 1);
        try {
          const meta = await structure(p, tbl, false, false);
          collected.push({
            name: tbl,
            columns: meta.fields.rows.map((r) => ({
              name: String(r[sqlite ? 1 : 0] ?? ""),
              type: String(r[sqlite ? 2 : 1] ?? ""),
              nullable: sqlite ? r[3] !== "1" : pg ? r[2] !== "t" : r[3] === "YES",
              pk: sqlite ? r[5] === "1" : pg ? meta.keys.includes(String(r[0] ?? "")) : r[4] === "PRI",
              def: String(r[sqlite ? 4 : pg ? 3 : 5] ?? ""),
              comment: sqlite ? "" : String(r[pg ? 4 : 8] ?? ""),
            })),
          });
        } catch {
          // skip
        }
      }
      const dbName = p.database || p.name || "database";
      const content = generateDataDictionary(dbName, collected, format);
      download(content, `${dbName}_dictionary.${format}`);
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`导出数据字典 · ${p.database || p.name}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <p className="muted">将扫描当前库全部 {tables.length} 张表结构并生成完整数据字典文档。</p>
        <SelectField
          label="导出格式"
          value={format}
          change={(v) => setFormat(v as "md" | "html")}
          options={[
            { value: "md", label: "Markdown (.md)" },
            { value: "html", label: "HTML 网页 (.html)" },
          ]}
        />
        {busy && <p className="muted">正在扫描表结构：{progress} / {tables.length}…</p>}
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void generate()}>
          <Download size={13} /> {busy ? "生成中…" : "生成并下载"}
        </button>
      </footer>
    </Modal>
  );
}

export function TableSpaceModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [rows, setRows] = useState<{ name: string; rows: number; dataKb: number; indexKb: number; totalKb: number }[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const eng = driver(p.engine);

  useEffect(() => {
    let alive = true;
    async function load() {
      setBusy(true);
      setError("");
      try {
        if (eng === "PostgreSQL") {
          const sc = (p.schema || "public").replaceAll("'", "''");
          const res = await query(
            p,
            `SELECT relname, n_live_tup, pg_relation_size(relid)/1024, pg_indexes_size(relid)/1024 FROM pg_stat_user_tables WHERE schemaname='${sc}' ORDER BY pg_total_relation_size(relid) DESC LIMIT 100`,
            0,
            100,
            false,
          );
          if (alive) {
            setRows(
              res.rows.map((r) => {
                const d = Number(r[2] ?? 0);
                const ix = Number(r[3] ?? 0);
                return { name: r[0] ?? "", rows: Number(r[1] ?? 0), dataKb: d, indexKb: ix, totalKb: d + ix };
              }),
            );
          }
        } else if (p.database) {
          const dbEsc = p.database.replaceAll("'", "''");
          const res = await query(
            p,
            `SELECT TABLE_NAME, IFNULL(TABLE_ROWS,0), ROUND(IFNULL(DATA_LENGTH,0)/1024,1), ROUND(IFNULL(INDEX_LENGTH,0)/1024,1) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${dbEsc}' ORDER BY (IFNULL(DATA_LENGTH,0)+IFNULL(INDEX_LENGTH,0)) DESC LIMIT 100`,
            0,
            100,
            false,
          );
          if (alive) {
            setRows(
              res.rows.map((r) => {
                const d = Number(r[2] ?? 0);
                const ix = Number(r[3] ?? 0);
                return { name: r[0] ?? "", rows: Number(r[1] ?? 0), dataKb: d, indexKb: ix, totalKb: d + ix };
              }),
            );
          }
        }
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        if (alive) setBusy(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [p.id, p.database, p.schema]);

  const maxKb = Math.max(...rows.map((r) => r.totalKb), 1);

  return (
    <Modal title={`库表空间排行 · ${p.database || p.name}`} dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        {busy && <p className="muted">正在统计表空间…</p>}
        {error && <div className="warning-box">{error}</div>}
        {!busy && (
          <div className="db-design-grid-wrap">
            <table className="db-design-grid">
              <thead>
                <tr>
                  <th>表名</th>
                  <th>估算行数</th>
                  <th>数据 (KB)</th>
                  <th>索引 (KB)</th>
                  <th>占比</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td>{r.rows}</td>
                    <td>{r.dataKb}</td>
                    <td>{r.indexKb}</td>
                    <td style={{ minWidth: 120 }}>
                      <div className="db-space-bar">
                        <span style={{ width: `${Math.max(2, (r.totalKb / maxKb) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

export function ShortcutsModal({ dismiss }: { dismiss: () => void }) {
  const items: [string, string][] = [
    ["Ctrl + P", "快速跳转到任意表、视图、Redis 键或已保存查询"],
    ["Ctrl + Q", "在当前数据库新建查询"],
    ["Ctrl + Enter", "运行当前或选中的 SQL"],
    ["Ctrl + S", "保存查询 / 提交表格行修改"],
    ["Ctrl + /", "SQL 编辑器批量注释 / 取消注释"],
    ["Ctrl + F", "在当前表格页内高亮查找"],
    ["Ctrl + W", "关闭当前数据库标签页"],
    ["Shift + 点击表头", "多列组合排序 (ORDER BY)"],
    ["Ctrl / Shift + 点击行", "多选行进行批量复制或删除"],
    ["双击表头列分隔线", "自动适配该列最佳宽度"],
    ["F2 / Enter", "进入或提交单元格编辑"],
  ];
  return (
    <Modal title="数据库工作区快捷键" dismiss={dismiss}>
      <div className="dialog-content">
        <dl className="db-info-grid">
          {items.map(([k, desc]) => (
            <div key={k} className="db-info-row">
              <dt><code>{k}</code></dt>
              <dd>{desc}</dd>
            </div>
          ))}
        </dl>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill primary" onClick={dismiss}>
          知道了
        </button>
      </footer>
    </Modal>
  );
}

export function ErDiagramModal({
  p,
  tables,
  dismiss,
}: {
  p: Target;
  tables: string[];
  dismiss: () => void;
}) {
  const [nodes, setNodes] = useState<{ name: string; cols: { name: string; type: string; pk: boolean }[] }[]>([]);
  const [edges, setEdges] = useState<{ from: string; fromCol: string; to: string; toCol: string }[]>([]);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    async function build() {
      setBusy(true);
      setError("");
      const sqlite = p.engine === "SQLite";
      const pg = driver(p.engine) === "PostgreSQL";
      const sampled = tables.slice(0, 24);
      const list: { name: string; cols: { name: string; type: string; pk: boolean }[] }[] = [];
      try {
        for (const tbl of sampled) {
          try {
            const meta = await structure(p, tbl, false, false);
            list.push({
              name: tbl,
              cols: meta.fields.rows.slice(0, 12).map((r) => ({
                name: String(r[sqlite ? 1 : 0] ?? ""),
                type: String(r[sqlite ? 2 : 1] ?? "").replace(/\(.+\)/, ""),
                pk: sqlite ? r[5] === "1" : pg ? meta.keys.includes(String(r[0] ?? "")) : r[4] === "PRI",
              })),
            });
          } catch {}
        }
        const rels: { from: string; fromCol: string; to: string; toCol: string }[] = [];
        if (sqlite) {
          for (const tbl of sampled) {
            try {
              const res = await query(p, `PRAGMA foreign_key_list(${ident(p, tbl)})`, 0, 100, false);
              res.rows.forEach((r) => {
                if (r[2] && r[3] && r[4]) rels.push({ from: tbl, fromCol: r[3], to: r[2], toCol: r[4] });
              });
            } catch {}
          }
        } else if (pg) {
          try {
            const sc = (p.schema || "public").replaceAll("'", "''");
            const res = await query(
              p,
              `SELECT c.conrelid::regclass::text, a.attname, c.confrelid::regclass::text, af.attname FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) JOIN pg_attribute af ON af.attrelid=c.confrelid AND af.attnum=ANY(c.confkey) WHERE c.contype='f' AND n.nspname='${sc}' LIMIT 200`,
              0,
              200,
              false,
            );
            res.rows.forEach((r) => {
              if (r[0] && r[1] && r[2] && r[3]) {
                const clean = (s: string) => s.replace(/^[^.]+\./, "").replace(/^"|"$/g, "");
                rels.push({ from: clean(r[0]), fromCol: r[1], to: clean(r[2]), toCol: r[3] });
              }
            });
          } catch {}
        } else if (p.database) {
          try {
            const dbEsc = p.database.replaceAll("'", "''");
            const res = await query(
              p,
              `SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA='${dbEsc}' AND REFERENCED_TABLE_NAME IS NOT NULL`,
              0,
              200,
              false,
            );
            res.rows.forEach((r) => {
              if (r[0] && r[1] && r[2] && r[3]) {
                rels.push({ from: r[0], fromCol: r[1], to: r[2], toCol: r[3] });
              }
            });
          } catch {}
        }
        if (alive) {
          setNodes(list);
          setEdges(rels);
        }
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        if (alive) setBusy(false);
      }
    }
    void build();
    return () => {
      alive = false;
    };
  }, [p.id, p.database, tables.join(",")]);

  const cardW = 210;
  const gapX = 48;
  const gapY = 36;
  const colsPerRow = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(nodes.length))));
  const positions = new Map<string, { x: number; y: number; h: number }>();
  const rowHeights: number[] = [];
  nodes.forEach((n, idx) => {
    const r = Math.floor(idx / colsPerRow);
    const h = 34 + n.cols.length * 20 + 8;
    rowHeights[r] = Math.max(rowHeights[r] ?? 0, h);
  });
  nodes.forEach((n, idx) => {
    const r = Math.floor(idx / colsPerRow);
    const c = idx % colsPerRow;
    const x = 24 + c * (cardW + gapX);
    let y = 24;
    for (let k = 0; k < r; k++) y += (rowHeights[k] ?? 120) + gapY;
    positions.set(n.name, { x, y, h: 34 + n.cols.length * 20 + 8 });
  });
  const totalW = Math.max(520, 48 + colsPerRow * (cardW + gapX));
  const totalH = Math.max(320, 48 + rowHeights.reduce((s, h) => s + h + gapY, 0));

  function exportSvg() {
    const el = document.querySelector(".db-er-svg");
    if (el) download(el.outerHTML, `${p.database || p.name || "schema"}_er.svg`);
  }

  return (
    <Modal title={`ER 关系图 · ${p.database || p.name}`} dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        <div className="db-proc-bar">
          <span className="muted">
            已渲染 {nodes.length} 张表 · {edges.length} 条外键关系 {tables.length > 24 ? "（仅展示前 24 张）" : ""}
          </span>
          <div className="db-proc-tabs">
            <button type="button" className="pill" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}>
              缩小
            </button>
            <button type="button" className="pill" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className="pill" onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.15).toFixed(2)))}>
              放大
            </button>
            <button type="button" className="pill primary" disabled={busy || !nodes.length} onClick={exportSvg}>
              <Download size={13} /> 导出 SVG
            </button>
          </div>
        </div>
        {error && <div className="warning-box">{error}</div>}
        {busy ? (
          <p className="muted">正在扫描表结构与外键关系…</p>
        ) : (
          <div className="db-er-canvas">
            <svg
              className="db-er-svg"
              xmlns="http://www.w3.org/2000/svg"
              width={totalW * zoom}
              height={totalH * zoom}
              viewBox={`0 0 ${totalW} ${totalH}`}
            >
              {edges.map((e, i) => {
                const a = positions.get(e.from);
                const b = positions.get(e.to);
                if (!a || !b) return null;
                const x1 = a.x + cardW / 2;
                const y1 = a.y + a.h / 2;
                const x2 = b.x + cardW / 2;
                const y2 = b.y + b.h / 2;
                return (
                  <line
                    key={i}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="#2dd4bf"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  >
                    <title>{`${e.from}.${e.fromCol} → ${e.to}.${e.toCol}`}</title>
                  </line>
                );
              })}
              {nodes.map((n) => {
                const pos = positions.get(n.name)!;
                return (
                  <g key={n.name} transform={`translate(${pos.x},${pos.y})`}>
                    <rect width={cardW} height={pos.h} rx="6" fill="var(--surface-toolbar)" stroke="var(--edge)" />
                    <rect width={cardW} height="28" rx="6" fill="var(--surface-subtle)" />
                    <text x="10" y="18" fill="var(--text)" fontSize="12" fontWeight="600">
                      {n.name.slice(0, 24)}
                    </text>
                    {n.cols.map((c, idx) => (
                      <g key={c.name + idx} transform={`translate(0,${34 + idx * 20})`}>
                        <text x="10" y="13" fill={c.pk ? "var(--accent)" : "var(--text)"} fontSize="11">
                          {(c.pk ? "🔑 " : "") + c.name.slice(0, 16)}
                        </text>
                        <text x={cardW - 8} y="13" textAnchor="end" fill="var(--muted)" fontSize="10">
                          {c.type.slice(0, 10)}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function DataDiffModal({
  source,
  table,
  targets,
  dismiss,
  openSql,
}: {
  source: Target;
  table: string;
  targets: Target[];
  dismiss: () => void;
  openSql: (dst: Target, sql: string) => void;
}) {
  const candidates = targets.filter((t) => scope(t) !== scope(source));
  const [dstKey, setDstKey] = useState(() => (candidates[0] ? scope(candidates[0]) : ""));
  const [dstTable, setDstTable] = useState(table);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState("");
  const [syncSql, setSyncSql] = useState("");
  const [error, setError] = useState("");

  async function compareData() {
    const dst = candidates.find((t) => scope(t) === dstKey);
    if (!dst || !dstTable.trim()) return setError("请选择目标数据库和表名");
    setBusy(true);
    setError("");
    setSummary("");
    setSyncSql("");
    try {
      const meta = await structure(source, table, false, false);
      const pk = meta.keys[0];
      if (!pk) throw Error("源表缺少主键，无法按主键对比数据");
      const [srcPage, dstPage] = await Promise.all([
        query(source, `SELECT * FROM ${ident(source, table)}`, 0, 1000, false),
        query(dst, `SELECT * FROM ${ident(dst, dstTable.trim())}`, 0, 1000, false),
      ]);
      const srcPkIdx = srcPage.columns.indexOf(pk);
      const dstPkIdx = dstPage.columns.indexOf(pk);
      if (srcPkIdx < 0 || dstPkIdx < 0) throw Error(`两张表均需包含主键列 ${pk}`);
      const mysqlDst = driver(dst.engine) !== "PostgreSQL" && dst.engine !== "SQLite";
      const litVal = (v: string | null) => (v == null ? "NULL" : sqlLit(v, mysqlDst));
      const dstMap = new Map<string, (string | null)[]>();
      dstPage.rows.forEach((r) => {
        const k = r[dstPkIdx];
        if (k != null) dstMap.set(k, r);
      });
      const srcMap = new Map<string, (string | null)[]>();
      const sqls: string[] = [];
      let added = 0,
        updated = 0,
        deleted = 0;
      const tblIdent = ident(dst, dstTable.trim());
      const colList = srcPage.columns.map((c) => quoteIdent(dst, c)).join(", ");
      for (const r of srcPage.rows) {
        const k = r[srcPkIdx];
        if (k == null) continue;
        srcMap.set(k, r);
        const match = dstMap.get(k);
        if (!match) {
          added++;
          sqls.push(`INSERT INTO ${tblIdent} (${colList}) VALUES (${r.map(litVal).join(", ")});`);
        } else {
          const diffs: string[] = [];
          srcPage.columns.forEach((c, idx) => {
            const dIdx = dstPage.columns.indexOf(c);
            if (dIdx >= 0 && r[idx] !== match[dIdx]) {
              diffs.push(`${quoteIdent(dst, c)} = ${litVal(r[idx])}`);
            }
          });
          if (diffs.length) {
            updated++;
            sqls.push(`UPDATE ${tblIdent} SET ${diffs.join(", ")} WHERE ${quoteIdent(dst, pk)} = ${litVal(k)};`);
          }
        }
      }
      for (const [k] of dstMap) {
        if (!srcMap.has(k)) {
          deleted++;
          sqls.push(`-- DELETE FROM ${tblIdent} WHERE ${quoteIdent(dst, pk)} = ${litVal(k)};`);
        }
      }
      setSummary(`对比前 1000 行（主键 ${pk}）：新增 ${added} 行 · 变更 ${updated} 行 · 目标多余 ${deleted} 行`);
      setSyncSql(sqls.join("\n"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`表数据对比 (Data Diff) · ${table}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content db-proc-modal">
        <p className="muted">源表：{shortTargetLabel(source)} / {table}</p>
        {candidates.length ? (
          <div className="db-diff-pickers">
            <SelectField
              label="目标数据库"
              value={dstKey}
              change={setDstKey}
              options={candidates.map((t) => ({ value: scope(t), label: shortTargetLabel(t) }))}
            />
            <input
              style={{ height: 32, padding: "4px 8px" }}
              value={dstTable}
              onChange={(e) => setDstTable(e.target.value)}
              placeholder="目标表名"
            />
            <button type="button" className="pill primary" disabled={busy} onClick={() => void compareData()}>
              {busy ? "对比中…" : "开始对比"}
            </button>
          </div>
        ) : (
          <div className="warning-box">请先连接至少两个数据库后再进行表数据对比</div>
        )}
        {error && <div className="warning-box">{error}</div>}
        {summary && <div className="db-ok-box">{summary}</div>}
        {syncSql && <pre className="command-output db-ddl-preview">{syncSql}</pre>}
      </div>
      <footer className="dialog-actions">
        {syncSql && (
          <>
            <button type="button" className="pill" onClick={() => void writeText(syncSql).catch(() => {})}>
              <Copy size={13} /> 复制同步 SQL
            </button>
            <button
              type="button"
              className="pill primary"
              onClick={() => {
                const dst = candidates.find((t) => scope(t) === dstKey);
                if (dst) openSql(dst, syncSql);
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

export function RedisNewKeyModal({
  p,
  dismiss,
  created,
}: {
  p: Target;
  dismiss: () => void;
  created: (keyName: string) => Promise<void>;
}) {
  const [keyName, setKeyName] = useState("");
  const [keyType, setKeyType] = useState<"string" | "hash" | "list" | "set">("string");
  const [field, setField] = useState("");
  const [val, setVal] = useState("");
  const [ttl, setTtl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    const k = keyName.trim();
    if (!k) return setError("请输入 Key 名称");
    setBusy(true);
    setError("");
    const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    try {
      let cmd = "";
      if (keyType === "string") cmd = `SET ${q(k)} ${q(val)}`;
      else if (keyType === "hash") cmd = `HSET ${q(k)} ${q(field || "field1")} ${q(val)}`;
      else if (keyType === "list") cmd = `RPUSH ${q(k)} ${q(val)}`;
      else cmd = `SADD ${q(k)} ${q(val)}`;
      const { request } = await import("./data");
      const { wire } = await import("./dbClient");
      await request("database_document", { profile: wire(p), object: k, action: "command", value: cmd });
      if (ttl.trim() && /^\d+$/.test(ttl.trim())) {
        await request("database_document", {
          profile: wire(p),
          object: k,
          action: "command",
          value: `EXPIRE ${q(k)} ${ttl.trim()}`,
        });
      }
      await created(k);
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="新增 Redis 键" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="field">
          <span>键名 (Key)</span>
          <input autoFocus value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="如：app:user:1001" />
        </label>
        <SelectField
          label="数据类型"
          value={keyType}
          change={(v) => setKeyType(v as "string" | "hash" | "list" | "set")}
          options={[
            { value: "string", label: "String" },
            { value: "hash", label: "Hash" },
            { value: "list", label: "List" },
            { value: "set", label: "Set" },
          ]}
        />
        {keyType === "hash" && (
          <label className="field">
            <span>初始 Field</span>
            <input value={field} onChange={(e) => setField(e.target.value)} placeholder="field1" />
          </label>
        )}
        <label className="field">
          <span>初始值 (Value)</span>
          <textarea rows={4} className="mono" value={val} onChange={(e) => setVal(e.target.value)} />
        </label>
        <label className="field">
          <span>TTL 过期时间（秒，留空为永不过期）</span>
          <input value={ttl} onChange={(e) => setTtl(e.target.value.replace(/\D/g, ""))} placeholder="可选" />
        </label>
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "创建中…" : "创建"}
        </button>
      </footer>
    </Modal>
  );
}

export function RedisInfoModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [metrics, setMetrics] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  async function loadInfo() {
    setBusy(true);
    setError("");
    try {
      const { request } = await import("./data");
      const { wire } = await import("./dbClient");
      const res = await request<{ rows: (string | null)[][] }>("database_document", {
        profile: wire(p),
        object: "",
        action: "command",
        value: "INFO",
      });
      const raw = res.rows.map((r) => r[0] ?? "").join("\n");
      const map: Record<string, string> = {};
      for (const line of raw.split(/\r?\n/)) {
        if (!line || line.startsWith("#")) continue;
        const idx = line.indexOf(":");
        if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      const hits = Number(map.keyspace_hits ?? 0);
      const misses = Number(map.keyspace_misses ?? 0);
      const ratio = hits + misses > 0 ? ((hits / (hits + misses)) * 100).toFixed(1) + "%" : "-";
      const items: [string, string][] = [
        ["Redis 版本", map.redis_version ?? "-"],
        ["运行模式", map.redis_mode ?? "-"],
        ["运行时长", map.uptime_in_days ? `${map.uptime_in_days} 天 (${map.uptime_in_seconds}s)` : "-"],
        ["当前连接数", map.connected_clients ?? "-"],
        ["已用内存", map.used_memory_human ?? "-"],
        ["峰值内存", map.used_memory_peak_human ?? "-"],
        ["缓存命中率", `${ratio} (hits=${hits}, misses=${misses})`],
        ["每秒命令数 (ops)", map.instantaneous_ops_per_sec ?? "-"],
      ];
      Object.entries(map)
        .filter(([k]) => /^db\d+$/.test(k))
        .forEach(([k, v]) => items.push([`Keyspace (${k})`, v]));
      setMetrics(items);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadInfo();
  }, [p.id, p.database]);

  return (
    <Modal title={`Redis 服务器信息 · ${p.name || p.host}`} dismiss={dismiss}>
      <div className="dialog-content">
        <div className="db-proc-bar">
          <span className="muted">实时运行指标 (INFO)</span>
          <button type="button" className="pill" disabled={busy} onClick={() => void loadInfo()}>
            <RefreshCw size={13} /> 刷新
          </button>
        </div>
        {error && <div className="warning-box">{error}</div>}
        {busy ? (
          <p className="muted">正在读取 Redis INFO…</p>
        ) : (
          <dl className="db-info-grid">
            {metrics.map(([k, v]) => (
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

export function RedisBigKeysModal({
  p,
  keys,
  dismiss,
  openKey,
}: {
  p: Target;
  keys: string[];
  dismiss: () => void;
  openKey: (k: string) => void;
}) {
  const [rows, setRows] = useState<{ key: string; type: string; size: number }[]>([]);
  const [busy, setBusy] = useState(true);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let alive = true;
    async function scan() {
      setBusy(true);
      const { request } = await import("./data");
      const { wire } = await import("./dbClient");
      const sampled = keys.slice(0, 80);
      const list: { key: string; type: string; size: number }[] = [];
      const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
      for (let i = 0; i < sampled.length; i++) {
        if (!alive) return;
        const k = sampled[i];
        setProgress(i + 1);
        try {
          const tRes = await request<{ rows: (string | null)[][] }>("database_document", {
            profile: wire(p),
            object: k,
            action: "command",
            value: `TYPE ${q(k)}`,
          });
          const t = (tRes.rows[0]?.[0] ?? "string").toLowerCase();
          const lenCmd =
            t === "hash"
              ? "HLEN"
              : t === "list"
                ? "LLEN"
                : t === "set"
                  ? "SCARD"
                  : t === "zset"
                    ? "ZCARD"
                    : "STRLEN";
          const sRes = await request<{ rows: (string | null)[][] }>("database_document", {
            profile: wire(p),
            object: k,
            action: "command",
            value: `${lenCmd} ${q(k)}`,
          });
          list.push({ key: k, type: t, size: Number(sRes.rows[0]?.[0] ?? 0) });
        } catch {}
      }
      if (alive) {
        setRows(list.sort((a, b) => b.size - a.size).slice(0, 20));
        setBusy(false);
      }
    }
    void scan();
    return () => {
      alive = false;
    };
  }, [p.id, p.database, keys.join(",")]);

  const maxSize = Math.max(...rows.map((r) => r.size), 1);

  return (
    <Modal title={`Redis BigKeys Top 20 · db${p.database || "0"}`} dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        {busy ? (
          <p className="muted">正在扫描大键：{progress} / {Math.min(80, keys.length)}…</p>
        ) : (
          <div className="db-design-grid-wrap">
            <table className="db-design-grid">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>类型</th>
                  <th>长度 / 字节</th>
                  <th>占比</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <button
                        type="button"
                        className="db-count-btn"
                        title={r.key}
                        onClick={() => {
                          openKey(r.key);
                          dismiss();
                        }}
                      >
                        {r.key.length > 42 ? r.key.slice(0, 42) + "…" : r.key}
                      </button>
                    </td>
                    <td>{r.type}</td>
                    <td>{r.size}</td>
                    <td style={{ minWidth: 100 }}>
                      <div className="db-space-bar">
                        <span style={{ width: `${Math.max(2, (r.size / maxSize) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

export function MockDataModal({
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
  const [count, setCount] = useState("20");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function generate() {
    const total = Math.max(1, Math.min(500, Number.parseInt(count, 10) || 20));
    setBusy(true);
    setError("");
    setStatus("正在读取表字段…");
    try {
      const meta = await structure(p, table, false, false);
      const sqlite = p.engine === "SQLite";
      const pg = driver(p.engine) === "PostgreSQL";
      const mysql = !sqlite && !pg;
      const cols = meta.fields.rows
        .map((r) => {
          const name = String(r[sqlite ? 1 : 0] ?? "");
          const type = String(r[sqlite ? 2 : 1] ?? "");
          const extra = String(r[6] ?? "");
          const isAuto = /auto_increment/i.test(extra) || (sqlite && r[5] === "1" && /int/i.test(type));
          return { name, type, isAuto };
        })
        .filter((c) => c.name && !c.isAuto);
      if (!cols.length) throw Error("未找到可写入的非自增字段");
      const colList = cols.map((c) => quoteIdent(p, c.name)).join(", ");
      const tbl = ident(p, table);
      for (let i = 0; i < total; i += 25) {
        const batchCount = Math.min(25, total - i);
        const vals = Array.from({ length: batchCount }, (_, k) => {
          const seq = i + k;
          return (
            "(" +
            cols.map((c) => sqlLit(generateMockValue(c.name, c.type, seq), mysql)).join(", ") +
            ")"
          );
        }).join(", ");
        await query(p, `INSERT INTO ${tbl} (${colList}) VALUES ${vals}`, 0, 1, true);
        setStatus(`已生成 ${Math.min(total, i + batchCount)} / ${total} 行…`);
      }
      setStatus(`成功生成 ${total} 条测试数据`);
      await done();
    } catch (e) {
      setError("生成失败：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`生成测试数据 · ${table}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="field">
          <span>生成行数（1–500）</span>
          <input
            type="number"
            min={1}
            max={500}
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <p className="muted">将自动跳过自增主键，并按字段名与数据类型生成仿真值（如 email、日期、数值、布尔等）。</p>
        {status && <div className="db-ok-box">{status}</div>}
        {error && <div className="warning-box">{error}</div>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          关闭
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void generate()}>
          {busy ? "生成中…" : "开始生成"}
        </button>
      </footer>
    </Modal>
  );
}

export function UserGrantsModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [users, setUsers] = useState<{ user: string; host: string }[]>([]);
  const [selected, setSelected] = useState<{ user: string; host: string } | null>(null);
  const [grants, setGrants] = useState<string[]>([]);
  const [newUser, setNewUser] = useState({ name: "", host: "%", password: "", db: "*", priv: "ALL PRIVILEGES" });
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const pg = driver(p.engine) === "PostgreSQL";

  async function loadUsers() {
    setBusy(true);
    setError("");
    try {
      const res = await query(
        p,
        pg
          ? "SELECT rolname, CASE WHEN rolsuper THEN 'SUPERUSER' ELSE 'USER' END FROM pg_roles ORDER BY rolname"
          : "SELECT User, Host FROM mysql.user ORDER BY User, Host",
        0,
        200,
        false,
      );
      setUsers(res.rows.map((r) => ({ user: r[0] ?? "", host: r[1] ?? "" })).filter((u) => u.user));
    } catch (e) {
      setError("读取用户列表失败（可能需要管理员权限）：" + String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, [p.id]);

  async function loadGrants(u: { user: string; host: string }) {
    setSelected(u);
    setGrants([]);
    setError("");
    try {
      if (pg) {
        const uEsc = u.user.replaceAll("'", "''");
        const res = await query(
          p,
          `SELECT table_schema || '.' || table_name || ': ' || privilege_type FROM information_schema.role_table_grants WHERE grantee='${uEsc}' LIMIT 100`,
          0,
          100,
          false,
        );
        setGrants(res.rows.map((r) => r[0] ?? "").filter(Boolean));
      } else {
        const res = await query(
          p,
          `SHOW GRANTS FOR '${u.user.replaceAll("'", "''")}'@'${u.host.replaceAll("'", "''")}'`,
          0,
          100,
          false,
        );
        setGrants(res.rows.map((r) => r[0] ?? "").filter(Boolean));
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function createUser() {
    if (!newUser.name.trim()) return setError("请输入用户名");
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const u = newUser.name.trim().replaceAll("'", "''");
      const pwd = newUser.password.replaceAll("'", "''");
      if (pg) {
        await query(p, `CREATE USER ${quoteIdent(p, newUser.name.trim())} WITH PASSWORD '${pwd}'`, 0, 1, true);
      } else {
        const h = (newUser.host.trim() || "%").replaceAll("'", "''");
        await query(p, `CREATE USER '${u}'@'${h}' IDENTIFIED BY '${pwd}'`, 0, 1, true);
        const targetDb = newUser.db.trim() === "*" ? "*.*" : `${quoteIdent(p, newUser.db.trim())}.*`;
        await query(p, `GRANT ${newUser.priv} ON ${targetDb} TO '${u}'@'${h}'`, 0, 1, true);
        await query(p, "FLUSH PRIVILEGES", 0, 1, true);
      }
      setStatus(`已创建用户 ${newUser.name.trim()}`);
      setNewUser({ name: "", host: "%", password: "", db: "*", priv: "ALL PRIVILEGES" });
      await loadUsers();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`用户与权限管理 · ${p.name || p.host}`} dismiss={() => !busy && dismiss()}>
      <div className="dialog-content db-proc-modal">
        <div className="db-fk-add">
          <input
            placeholder="新用户名"
            value={newUser.name}
            onChange={(e) => setNewUser((o) => ({ ...o, name: e.target.value }))}
          />
          {!pg && (
            <input
              placeholder="主机 (%)"
              value={newUser.host}
              onChange={(e) => setNewUser((o) => ({ ...o, host: e.target.value }))}
            />
          )}
          <input
            type="password"
            placeholder="密码"
            value={newUser.password}
            onChange={(e) => setNewUser((o) => ({ ...o, password: e.target.value }))}
          />
          {!pg && (
            <input
              placeholder="授权库 (* 为全部)"
              value={newUser.db}
              onChange={(e) => setNewUser((o) => ({ ...o, db: e.target.value }))}
            />
          )}
          <button type="button" className="pill primary" disabled={busy} onClick={() => void createUser()}>
            <Plus size={13} /> 创建并授权
          </button>
        </div>
        {status && <div className="db-ok-box">{status}</div>}
        {error && <div className="warning-box">{error}</div>}
        <div className="db-design-grid-wrap" style={{ maxHeight: "26vh" }}>
          <table className="db-design-grid db-redis-clickable">
            <thead>
              <tr>
                <th>用户</th>
                <th>{pg ? "角色" : "允许主机"}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr
                  key={u.user + "@" + u.host}
                  data-selected={selected?.user === u.user && selected?.host === u.host || undefined}
                  onClick={() => void loadGrants(u)}
                >
                  <td><code>{u.user}</code></td>
                  <td>{u.host}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected && (
          <div className="db-designer-sql">
            <small>权限明细 ({selected.user}{!pg ? "@" + selected.host : ""})：</small>
            <pre className="command-output db-ddl-preview">
              {grants.length ? grants.join("\n") : "无显式表级权限记录"}
            </pre>
          </div>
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

export function RedisPubSubModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [channel, setChannel] = useState("");
  const [message, setMessage] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function publish() {
    if (!channel.trim() || !message.trim()) return;
    setBusy(true);
    setError("");
    const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    try {
      const { request } = await import("./data");
      const { wire } = await import("./dbClient");
      const res = await request<{ rows: (string | null)[][] }>("database_document", {
        profile: wire(p),
        object: "",
        action: "command",
        value: `PUBLISH ${q(channel.trim())} ${q(message)}`,
      });
      const receivers = res.rows[0]?.[0] ?? "0";
      setLogs((old) => [`[${new Date().toLocaleTimeString()}] PUBLISH ${channel.trim()} -> ${receivers} 个订阅者收到`, ...old]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Redis Pub/Sub 调试 · ${p.name || p.host}`} dismiss={dismiss}>
      <div className="dialog-content">
        <label className="field">
          <span>频道名 (Channel)</span>
          <input autoFocus value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="例如：events:order" />
        </label>
        <label className="field">
          <span>发布消息内容 (Payload)</span>
          <textarea rows={4} className="mono" value={message} onChange={(e) => setMessage(e.target.value)} placeholder='{"event":"created"}' />
        </label>
        {error && <div className="warning-box">{error}</div>}
        {logs.length > 0 && <pre className="command-output db-ddl-preview">{logs.join("\n")}</pre>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={dismiss}>
          关闭
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={busy || !channel.trim() || !message.trim()}
          onClick={() => void publish()}
        >
          {busy ? "发送中…" : "发布消息 (PUBLISH)"}
        </button>
      </footer>
    </Modal>
  );
}

type BackupPreset = { id: string; name: string; database: string; withData: boolean };
const BACKUP_PRESETS_KEY = "kavro-db-backup-presets-v1:";

export function BackupPresetsModal({
  p,
  runDump,
  dismiss,
}: {
  p: Target;
  runDump: (target: Target, withData: boolean) => void;
  dismiss: () => void;
}) {
  const storeKey = BACKUP_PRESETS_KEY + p.id;
  const [presets, setPresets] = useState<BackupPreset[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(storeKey) ?? "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [name, setName] = useState("");
  const [db, setDb] = useState(p.database || "");
  const [withData, setWithData] = useState(true);

  function saveList(next: BackupPreset[]) {
    setPresets(next);
    try {
      localStorage.setItem(storeKey, JSON.stringify(next));
    } catch {}
  }

  return (
    <Modal title={`快捷备份预设 · ${p.name || p.host}`} dismiss={dismiss}>
      <div className="dialog-content">
        <div className="db-fk-add">
          <input placeholder="预设名称" value={name} onChange={(e) => setName(e.target.value)} />
          <input placeholder="数据库名" value={db} onChange={(e) => setDb(e.target.value)} />
          <label className="checkbox">
            <input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />
            <span>含数据</span>
          </label>
          <button
            type="button"
            className="pill primary"
            disabled={!name.trim() || !db.trim()}
            onClick={() => {
              saveList([{ id: crypto.randomUUID(), name: name.trim(), database: db.trim(), withData }, ...presets]);
              setName("");
            }}
          >
            <Plus size={13} /> 保存预设
          </button>
        </div>
        {presets.length ? (
          presets.map((item) => (
            <div key={item.id} className="db-saved-row">
              <button
                className="db-saved-item"
                onClick={() => {
                  runDump({ ...p, database: item.database }, item.withData);
                  dismiss();
                }}
              >
                <strong>{item.name}</strong>
                <code>{item.database} · {item.withData ? "结构 + 数据" : "仅结构"} · 点击立即备份</code>
              </button>
              <IconButton
                label="删除预设"
                onClick={() => saveList(presets.filter((x) => x.id !== item.id))}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          ))
        ) : (
          <p className="muted">暂无备份预设，可在上方添加一个常用库备份方案。</p>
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
