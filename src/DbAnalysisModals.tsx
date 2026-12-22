import { useEffect, useRef, useState } from "react";
import { DbErrorBanner } from "./DbModalFeedback";
import { Copy, Download, Plus, RefreshCw, Trash2 } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { discover, ident, query, quoteIdent, scope, shortTargetLabel, structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";
import { download } from "./dbDump";
import { generateMockValue } from "./dbExtraUtils";
import { sqlLit } from "./dbSqlHelpers";
import { buildMetaCacheKey, createMetadataCache } from "./useDbMetadataCache";
import { mapWithConcurrency } from "./asyncPool";

type ErNode = { name: string; cols: { name: string; type: string; pk: boolean }[] };
type ErEdge = { from: string; fromCol: string; to: string; toCol: string };
const erDiagramCache = createMetadataCache<{ nodes: ErNode[]; edges: ErEdge[] }>(120_000);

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
  const [refreshTick, setRefreshTick] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const cacheKey = buildMetaCacheKey(p.id, p.database, p.schema, JSON.stringify(tables.slice(0, 24).sort()));

  useEffect(() => {
    let alive = true;
    const cached = refreshTick === 0 ? erDiagramCache.get(cacheKey) : undefined;
    if (cached) {
      setNodes(cached.nodes);
      setEdges(cached.edges);
      setBusy(false);
      setError("");
      return;
    }
    async function build() {
      setBusy(true);
      setError("");
      const sqlite = p.engine === "SQLite";
      const pg = driver(p.engine) === "PostgreSQL";
      const sampled = tables.slice(0, 24);
      const list: { name: string; cols: { name: string; type: string; pk: boolean }[] }[] = [];
      const failedTables: string[] = [];
      try {
        const scanned = await mapWithConcurrency(
          sampled,
          4,
          async (tbl) => {
            try {
              const meta = await structure(p, tbl, false, false);
              return {
                name: tbl,
                cols: meta.fields.rows.slice(0, 12).map((r) => ({
                  name: String(r[sqlite ? 1 : 0] ?? ""),
                  type: String(r[sqlite ? 2 : 1] ?? "").replace(/\(.+\)/, ""),
                  pk: sqlite ? r[5] === "1" : pg ? meta.keys.includes(String(r[0] ?? "")) : r[4] === "PRI",
                })),
              };
            } catch (err) {
              failedTables.push(tbl);
              console.warn("加载 ER 图表结构失败:", err);
              return null;
            }
          },
          () => !alive,
        );
        for (const item of scanned) {
          if (item) list.push(item);
        }
        if (!alive) return;
        const rels: { from: string; fromCol: string; to: string; toCol: string }[] = [];
        if (sqlite) {
          for (const tbl of sampled) {
            if (!alive) return;
            try {
              const res = await query(p, `PRAGMA foreign_key_list(${ident(p, tbl)})`, 0, 100, false);
              res.rows.forEach((r) => {
                if (r[2] && r[3] && r[4]) rels.push({ from: tbl, fromCol: r[3], to: r[2], toCol: r[4] });
              });
            } catch (err) {
              console.warn("加载 SQLite 外键关系失败:", err);
            }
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
          } catch (err) {
            console.warn("加载 PostgreSQL 外键关系失败:", err);
          }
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
          } catch (err) {
            console.warn("加载外键关系失败:", err);
          }
        }
        if (!alive) return;
        if (failedTables.length === 0) {
          erDiagramCache.set(cacheKey, { nodes: list, edges: rels });
        } else {
          setError(`部分表读取失败（本次结果未缓存）：${failedTables.slice(0, 8).join("、")}${failedTables.length > 8 ? ` 等 ${failedTables.length} 张` : ""}`);
        }
        setNodes(list);
        setEdges(rels);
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
  }, [cacheKey, refreshTick]);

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
    const el = svgRef.current;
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
            <button
              type="button"
              className="pill"
              disabled={busy}
              onClick={() => {
                erDiagramCache.invalidate(cacheKey);
                setRefreshTick((n) => n + 1);
              }}
            >
              <RefreshCw size={13} /> 刷新
            </button>
            <button type="button" className="pill primary" disabled={busy || !nodes.length} onClick={exportSvg}>
              <Download size={13} /> 导出 SVG
            </button>
          </div>
        </div>
        <DbErrorBanner message={error} />
        {busy ? (
          <p className="muted">正在扫描表结构与外键关系…</p>
        ) : (
          <div className="db-er-canvas">
            <svg
              ref={svgRef}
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
          <div className="warning-box" role="status">请先连接至少两个数据库后再进行表数据对比</div>
        )}
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
    } catch (err) {
      console.warn("保存备份预设失败:", err);
    }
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
