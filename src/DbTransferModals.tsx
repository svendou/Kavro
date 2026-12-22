import { useEffect, useState } from "react";
import { DbErrorBanner } from "./DbModalFeedback";
import { Upload } from "lucide-react";
import { Modal, SelectField } from "./ui";
import { discover, ident, query, quoteIdent, scope, shortTargetLabel, structure, type Target } from "./dbClient";
import { driver } from "./dbProfiles";
import { statements } from "./sqlBatch";
import { parseCsv, sqlLit } from "./dbSqlHelpers";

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
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
        <DbErrorBanner message={error} />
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
          <div className="warning-box" role="status">请先连接至少两个数据库后再使用跨库数据传输</div>
        )}
        {progress && <div className="db-ok-box">{progress}</div>}
        <DbErrorBanner message={error} />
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
