import { useEffect, useRef, useState } from "react";
import { DbErrorBanner } from "./DbModalFeedback";
import { Copy, Minus, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { cancelDbQuery, discover, ident, query, quoteIdent, scope, shortTargetLabel, structure, tableColumns, type Target, wire } from "./dbClient";
import { driver } from "./dbProfiles";
import { download } from "./dbDump";
import { sqlLit } from "./dbSqlHelpers";
import { buildMetaCacheKey, createMetadataCache } from "./useDbMetadataCache";
import { mapWithConcurrency } from "./asyncPool";
import { buildColumnAlterSql, defaultTimestampType, rewriteCreateTableSchema, sameSchemaEngine } from "./dbSchemaDiff";

type SchemaColsMap = Record<string, Record<string, { type: string; nullable: boolean }>>;
const schemaColsCache = createMetadataCache<SchemaColsMap>(60_000);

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
    { id: crypto.randomUUID(), name: "created_at", type: defaultTimestampType(p.engine, driver), nullable: false, pk: false, autoInc: false, def: "CURRENT_TIMESTAMP", comment: "创建时间" },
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
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
  const [scanStatus, setScanStatus] = useState("");
  const [summary, setSummary] = useState<string[]>([]);
  const [diffSql, setDiffSql] = useState("");
  const [error, setError] = useState("");
  const cancelRef = useRef(false);
  const runIdRef = useRef(0);
  const activeReqsRef = useRef(new Set<string>());

  function cancelActiveRequests() {
    for (const reqId of activeReqsRef.current) {
      void cancelDbQuery(reqId);
    }
    activeReqsRef.current.clear();
  }

  useEffect(() => () => cancelActiveRequests(), []);

  async function loadCols(
    t: Target,
    forceRefresh = false,
    onProgress?: (done: number, total: number) => void,
    isStale?: () => boolean,
  ): Promise<{ map: SchemaColsMap; failed: string[] }> {
    const key = buildMetaCacheKey(t.id, t.database, t.schema, "schema-cols");
    if (forceRefresh) schemaColsCache.invalidate(key);
    const cached = schemaColsCache.get(key);
    if (cached) return { map: cached, failed: [] };
    const discoverReqId = crypto.randomUUID();
    activeReqsRef.current.add(discoverReqId);
    const cat = await discover(t, discoverReqId).finally(() => activeReqsRef.current.delete(discoverReqId));
    const tables = cat.objects.filter((o) => o.kind === "table").map((o) => o.name);
    const map: SchemaColsMap = {};
    const failed: string[] = [];
    let done = 0;
    onProgress?.(0, tables.length);
    await mapWithConcurrency(tables, 4, async (tbl) => {
      const reqId = crypto.randomUUID();
      activeReqsRef.current.add(reqId);
      try {
        const fields = await tableColumns(t, tbl, reqId);
        const sqlite = t.engine === "SQLite";
        const pg = driver(t.engine) === "PostgreSQL";
        const cols: Record<string, { type: string; nullable: boolean }> = {};
        for (const r of fields.rows) {
          if (sqlite && r[6] && r[6] !== "0") continue;
          if (pg && r[7]) continue;
          if (!sqlite && !pg && /generated/i.test(String(r[6] ?? ""))) continue;
          const name = String(r[sqlite ? 1 : 0] ?? "");
          const type = String(r[sqlite ? 2 : 1] ?? "");
          const nullable = sqlite ? r[3] !== "1" : pg ? r[2] !== "t" : r[3] === "YES";
          if (name) cols[name] = { type, nullable };
        }
        map[tbl] = cols;
      } catch (err) {
        failed.push(tbl);
        console.warn("SchemaDiff 无法读取的表:", tbl, err);
      } finally {
        activeReqsRef.current.delete(reqId);
        done += 1;
        if (!isStale?.()) onProgress?.(done, tables.length);
      }
    }, () => cancelRef.current || Boolean(isStale?.()));
    if (!failed.length && !cancelRef.current && !isStale?.()) {
      schemaColsCache.set(key, map);
    }
    return { map, failed };
  }

  async function runCompare(forceRefresh = false) {
    const src = candidates.find((t) => scope(t) === srcKey);
    const dst = candidates.find((t) => scope(t) === dstKey);
    if (!src || !dst) return;
    if (scope(src) === scope(dst)) return setError("请选择两个不同的目标数据库进行对比");
    if (!sameSchemaEngine(src.engine, dst.engine, driver)) {
      return setError(`暂不支持跨数据库引擎直接对比（${src.engine} ↔ ${dst.engine}），请选择相同引擎类型。`);
    }
    const myRunId = ++runIdRef.current;
    const isStale = () => runIdRef.current !== myRunId || cancelRef.current;
    cancelRef.current = false;
    setBusy(true);
    setError("");
    setSummary([]);
    setDiffSql("");
    try {
      setScanStatus("正在读取源库与目标库表结构…");
      let srcDone = 0;
      let srcTotal = 0;
      let dstDone = 0;
      let dstTotal = 0;
      const updateStatus = () => {
        if (isStale()) return;
        const total = srcTotal + dstTotal;
        if (!total) return;
        const done = srcDone + dstDone;
        setScanStatus(`正在扫描表结构：${done} / ${total} (${Math.round((done / total) * 100)}%)`);
      };
      const [srcRes, dstRes] = await Promise.all([
        loadCols(src, forceRefresh, (d, total) => { srcDone = d; srcTotal = total; updateStatus(); }, isStale),
        loadCols(dst, forceRefresh, (d, total) => { dstDone = d; dstTotal = total; updateStatus(); }, isStale),
      ]);
      if (isStale()) return;
      setScanStatus("");
      const partialFailures = [
        ...srcRes.failed.map((t) => `源库:${t}`),
        ...dstRes.failed.map((t) => `目标库:${t}`),
      ];
      if (partialFailures.length > 0) {
        setError(`以下表结构读取失败，已阻止生成同步 SQL 且不缓存本次结果：${partialFailures.slice(0, 12).join("、")}${partialFailures.length > 12 ? ` 等 ${partialFailures.length} 张表` : ""}`);
        return;
      }
      const srcMap = srcRes.map;
      const dstMap = dstRes.map;
      const notes: string[] = [];
      const sqls: string[] = [];
      for (const [tbl, srcCols] of Object.entries(srcMap)) {
        if (cancelRef.current || runIdRef.current !== myRunId) return;
        if (!dstMap[tbl]) {
          notes.push(`+ 新增表：${tbl}`);
          const ddlReqId = `diff-ddl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          activeReqsRef.current.add(ddlReqId);
          try {
            const st = await structure(src, tbl, false, true, ddlReqId);
            if (cancelRef.current || runIdRef.current !== myRunId) return;
            const srcSchema = driver(src.engine) === "PostgreSQL" ? (src.schema || "public") : src.database;
            const dstSchema = driver(dst.engine) === "PostgreSQL" ? (dst.schema || "public") : dst.database;
            const rewritten = rewriteCreateTableSchema(st.ddl, srcSchema, dstSchema, tbl, dst.engine, driver);
            sqls.push((rewritten.warning ?? "") + rewritten.sql);
          } catch {
            if (cancelRef.current || runIdRef.current !== myRunId) return;
            sqls.push(`-- 需要创建表 ${ident(dst, tbl)}`);
          } finally {
            activeReqsRef.current.delete(ddlReqId);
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
          } else {
            const alters = buildColumnAlterSql(
              dst.engine,
              ident(dst, tbl),
              quoteIdent(dst, col),
              dstCols[col],
              spec,
              driver,
            );
            if (alters.length) {
              const nullNote =
                dstCols[col].nullable !== spec.nullable
                  ? ` (${spec.nullable ? "NULL" : "NOT NULL"})`
                  : "";
              notes.push(`~ ${tbl}.${col}: ${dstCols[col].type} -> ${spec.type}${nullNote}`);
              sqls.push(...alters);
            }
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
      if (isStale()) return;
      setSummary(notes.length ? notes : ["两个数据库表结构完全一致"]);
      setDiffSql(sqls.join("\n"));
    } catch (e) {
      if (!isStale()) setError("对比失败：" + String(e));
    } finally {
      if (runIdRef.current === myRunId) {
        setBusy(false);
        setScanStatus("");
      }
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
          <button type="button" className="pill primary" disabled={busy} onClick={() => void runCompare(false)}>
            {busy ? "对比中…" : "开始对比"}
          </button>
          {busy ? (
            <button
              type="button"
              className="pill"
              onClick={() => {
                cancelRef.current = true;
                runIdRef.current += 1;
                cancelActiveRequests();
                setBusy(false);
                setScanStatus("");
                setError("已取消对比扫描。");
              }}
            >
              取消扫描
            </button>
          ) : (
            <button type="button" className="pill" disabled={busy} onClick={() => void runCompare(true)}>
              <RefreshCw size={13} /> 强制重算
            </button>
          )}
        </div>
        {busy && scanStatus && <p className="muted" role="status">{scanStatus}</p>}
        <DbErrorBanner message={error} />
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
              onClick={() => void writeText(diffSql).catch((err) => console.warn("复制差异 SQL 失败:", err))}
            >
              <Copy size={13} /> 复制差异 SQL
            </button>
            <button
              type="button"
              className="pill"
              onClick={() => download(diffSql, `schema_diff_${Date.now()}.sql`)}
            >
              导出 .sql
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
        <DbErrorBanner message={error} />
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
