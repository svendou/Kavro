import { useEffect, useRef, useState } from "react";
import { DbErrorBanner } from "./DbModalFeedback";
import { Copy, Download, RefreshCw } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Modal, SelectField } from "./ui";
import { cancelDbQuery, ident, query, structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";
import { download } from "./dbDump";
import { generateDataDictionary, type DictTable } from "./dbExtraUtils";
import { buildMetaCacheKey, createMetadataCache } from "./useDbMetadataCache";
import { mapWithConcurrency } from "./asyncPool";

const objectInfoCache = createMetadataCache<[string, string][]>(60_000);
const dictTablesCache = createMetadataCache<{ tables: DictTable[]; skipped: number }>(120_000);
type TableSpaceRow = { name: string; rows: number; dataKb: number; indexKb: number; totalKb: number };
const tableSpaceCache = createMetadataCache<TableSpaceRow[]>(30_000);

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
  const [refreshTick, setRefreshTick] = useState(0);
  const eng = driver(p.engine);

  const cacheKey = buildMetaCacheKey(p.id, p.database, p.schema, table);

  useEffect(() => {
    let alive = true;
    const cached = refreshTick === 0 ? objectInfoCache.get(cacheKey) : undefined;
    if (cached) {
      setInfo(cached);
      setBusy(false);
      setError("");
      return;
    }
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
        objectInfoCache.set(cacheKey, items);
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
  }, [cacheKey, refreshTick]);

  return (
    <Modal title={`对象信息 · ${table || p.database || p.name}`} dismiss={dismiss}>
      <div className="dialog-content">
        {busy && <p className="muted">正在读取元数据…</p>}
        <DbErrorBanner message={error} />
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
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() => {
            objectInfoCache.invalidate(cacheKey);
            setRefreshTick((n) => n + 1);
          }}
        >
          <RefreshCw size={13} /> 刷新
        </button>
        <button type="button" className="pill primary" onClick={dismiss}>
          关闭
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
  const [scanTotal, setScanTotal] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [format, setFormat] = useState<"md" | "html">("md");
  const [error, setError] = useState("");
  const [failedTables, setFailedTables] = useState<string[]>([]);
  const [partialTables, setPartialTables] = useState<DictTable[]>([]);
  const cancelRef = useRef(false);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);
  const activeReqsRef = useRef(new Set<string>());

  function cancelActiveRequests() {
    for (const reqId of activeReqsRef.current) {
      void cancelDbQuery(reqId);
    }
    activeReqsRef.current.clear();
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelRef.current = true;
      cancelActiveRequests();
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  async function generate(retryOnly = false) {
    if (busy) return;
    const myRunId = ++runIdRef.current;
    const isStale = () => !mountedRef.current || cancelRef.current || runIdRef.current !== myRunId;
    cancelRef.current = false;
    setBusy(true);
    setError("");
    setProgress(0);
    setScanTotal(retryOnly && failedTables.length ? failedTables.length : tables.length);
    const sqlite = p.engine === "SQLite";
    const pg = driver(p.engine) === "PostgreSQL";
    const dictCacheKey = buildMetaCacheKey(p.id, p.database, p.schema, JSON.stringify([...tables].sort()));
    try {
      let entry = retryOnly ? undefined : dictTablesCache.get(dictCacheKey);
      if (!entry) {
        const targets = retryOnly && failedTables.length ? failedTables : tables;
        const baseTables = retryOnly ? partialTables : [];
        let doneCount = 0;
        const failed: string[] = [];
        const results = await mapWithConcurrency(
          targets,
          4,
          async (tbl) => {
            const reqId = crypto.randomUUID();
            activeReqsRef.current.add(reqId);
            try {
              const meta = await structure(p, tbl, false, false, reqId);
              return {
                name: tbl,
                columns: meta.fields.rows.map((r) => ({
                  name: String(r[sqlite ? 1 : 0] ?? ""),
                  type: String(r[sqlite ? 2 : 1] ?? ""),
                  nullable: sqlite ? r[3] !== "1" : pg ? r[2] !== "t" : r[3] === "YES",
                  pk: sqlite ? r[5] === "1" : pg ? meta.keys.includes(String(r[0] ?? "")) : r[4] === "PRI",
                  def: String(r[sqlite ? 4 : pg ? 3 : 5] ?? ""),
                  comment: sqlite ? "" : String(r[pg ? 4 : 8] ?? ""),
                })),
              } satisfies DictTable;
            } catch (err) {
              failed.push(tbl);
              console.warn("导出数据字典跳过无法读取的表:", tbl, err);
              return null;
            } finally {
              activeReqsRef.current.delete(reqId);
              doneCount += 1;
              if (!isStale()) setProgress(doneCount);
            }
          },
          isStale,
        );
        if (isStale()) return;
        const collected = [...baseTables, ...results.filter((item): item is DictTable => item !== null)];
        entry = { tables: collected, skipped: failed.length };
        if (failed.length === 0) {
          dictTablesCache.set(dictCacheKey, entry);
          setFailedTables([]);
          setPartialTables([]);
        } else {
          setFailedTables(failed);
          setPartialTables(collected);
        }
      } else {
        setProgress(tables.length);
      }
      const dbName = p.database || p.name || "database";
      const content = generateDataDictionary(dbName, entry.tables, format);
      download(content, `${dbName}_dictionary.${format}`);
      if (entry.skipped > 0) {
        setError(`已导出 ${entry.tables.length} 张表，但有 ${entry.skipped} 张表读取失败（本次结果未缓存，可点击“重试失败表”）。`);
      } else {
        dismiss();
      }
    } catch (e) {
      if (!isStale()) setError(String(e));
    } finally {
      if (mountedRef.current && runIdRef.current === myRunId) setBusy(false);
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
        {busy && (
          <p className="muted" role="status">
            正在扫描表结构：{progress} / {scanTotal || tables.length}
            {(scanTotal || tables.length) ? ` (${Math.round((progress / (scanTotal || tables.length)) * 100)}%)` : ""} · 已耗时 {elapsedSec}s
          </p>
        )}
        <DbErrorBanner message={error} />
      </div>
      <footer className="dialog-actions">
        <button
          type="button"
          className="pill"
          onClick={() => {
            if (busy) {
              cancelRef.current = true;
              runIdRef.current += 1;
              cancelActiveRequests();
              setBusy(false);
              setError("已取消导出。");
            } else {
              dismiss();
            }
          }}
        >
          {busy ? "取消扫描" : "取消"}
        </button>
        {!busy && failedTables.length > 0 && (
          <button type="button" className="pill" onClick={() => void generate(true)}>
            <RefreshCw size={13} /> 重试失败表 ({failedTables.length})
          </button>
        )}
        <button type="button" className="pill primary" disabled={busy} onClick={() => void generate(false)}>
          <Download size={13} /> {busy ? "生成中…" : "生成并下载"}
        </button>
      </footer>
    </Modal>
  );
}

export function TableSpaceModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [rows, setRows] = useState<TableSpaceRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const eng = driver(p.engine);
  const cacheKey = buildMetaCacheKey(p.id, p.database, p.schema, "table-space");

  useEffect(() => {
    let alive = true;
    const cached = refreshTick === 0 ? tableSpaceCache.get(cacheKey) : undefined;
    if (cached) {
      setRows(cached);
      setBusy(false);
      setError("");
      return;
    }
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
          const mapped: TableSpaceRow[] = res.rows.map((r) => {
            const d = Number(r[2] ?? 0);
            const ix = Number(r[3] ?? 0);
            return { name: r[0] ?? "", rows: Number(r[1] ?? 0), dataKb: d, indexKb: ix, totalKb: d + ix };
          });
          tableSpaceCache.set(cacheKey, mapped);
          if (alive) setRows(mapped);
        } else if (p.database) {
          const dbEsc = p.database.replaceAll("'", "''");
          const res = await query(
            p,
            `SELECT TABLE_NAME, IFNULL(TABLE_ROWS,0), ROUND(IFNULL(DATA_LENGTH,0)/1024,1), ROUND(IFNULL(INDEX_LENGTH,0)/1024,1) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${dbEsc}' ORDER BY (IFNULL(DATA_LENGTH,0)+IFNULL(INDEX_LENGTH,0)) DESC LIMIT 100`,
            0,
            100,
            false,
          );
          const mapped: TableSpaceRow[] = res.rows.map((r) => {
            const d = Number(r[2] ?? 0);
            const ix = Number(r[3] ?? 0);
            return { name: r[0] ?? "", rows: Number(r[1] ?? 0), dataKb: d, indexKb: ix, totalKb: d + ix };
          });
          tableSpaceCache.set(cacheKey, mapped);
          if (alive) setRows(mapped);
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
  }, [cacheKey, refreshTick]);

  const maxKb = Math.max(...rows.map((r) => r.totalKb), 1);

  return (
    <Modal title={`库表空间排行 · ${p.database || p.name}`} dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        {busy && <p className="muted">正在统计表空间…</p>}
        <DbErrorBanner message={error} />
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
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() => {
            tableSpaceCache.invalidate(cacheKey);
            setRefreshTick((n) => n + 1);
          }}
        >
          <RefreshCw size={13} /> 刷新
        </button>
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
