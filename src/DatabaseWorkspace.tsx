import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Columns3, Database, Eye, FolderOpen, Pencil, Play, RefreshCw, Search, ShieldCheck, Table2 } from "lucide-react";
import { request } from "./data";
import "./styles/database.css";

type DatabaseInfo = { path: string; objects: {name: string; kind: string}[] };
type QueryResult = {
  columns: string[];
  rows: (string | null)[][];
  affected: number;
  elapsedMs: number;
  hasMore: boolean;
  pageSize: number;
};
type Preview = { sql: string; label: string; objectName?: string; offset: number; write?: boolean };
const pathKey = "kavro-database-path";
const fileName = (path: string) => path.split(/[\\/]/).pop();
const inspect = (path: string) => request<DatabaseInfo>("database_inspect", { request: { path, readOnly: true } });

export function DatabaseWorkspace() {
  const [path, setPath] = useState(() => localStorage.getItem(pathKey) ?? "");
  const [info, setInfo] = useState<DatabaseInfo>();
  const [filter, setFilter] = useState("");
  const [sql, setSql] = useState("SELECT name, type FROM sqlite_schema ORDER BY name;");
  const [result, setResult] = useState<QueryResult & Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const objects = info?.objects.filter(o => o.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const ready = !busy && info && path === info.path;
  const canRun = ready && !!sql.trim();

  async function connect(target?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const file = target ?? await request<string | null>("pick_local_path", {
        directory: false, initialDirectory: null, title: "打开 SQLite 数据库"
      });
      if (!file) return;
      setPath(file);
      setInfo(undefined);
      setResult(undefined);
      setFilter("");
      const next = await inspect(file);
      setInfo(next);
      localStorage.setItem(pathKey, file);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function run({sql, label, objectName, offset, write = false}: Preview) {
    if (!ready || !info) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const data = await request<QueryResult>("database_query", {
        request: { path: info.path, readOnly: !write }, sql, limit: 100, offset
      });
      setResult({...data, sql, label, objectName, offset, write});
      if (write) {
        try { setInfo(await inspect(info.path)); }
        catch (e) { setError("写入已完成，对象刷新失败 " + String(e)); }
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function execute(write = false) {
    if (canRun) void run({sql, label: write ? "写入" : "查询", offset: 0, write});
  }

  return <section className="db-workspace" aria-label="数据库工作区" aria-busy={busy}>
    <aside>
      <header><Database size={16}/><strong>SQLite</strong>
        <button className="icon" title="刷新对象" aria-label="刷新对象" disabled={!ready} onClick={() => void connect(info?.path)}><RefreshCw size={15}/></button>
      </header>
      <button className="pill" disabled={busy} onClick={() => void connect()}><FolderOpen size={15}/>打开数据库</button>
      <form onSubmit={e => { e.preventDefault(); if (path.trim()) void connect(path); }}>
        <input aria-label="数据库路径" placeholder="文件路径" disabled={busy} value={path} title={path} onChange={e => { setPath(e.target.value); setInfo(undefined); setResult(undefined); setError(""); }}/>
        <button className="icon" title="连接" aria-label="连接" disabled={busy || !path.trim()}><ChevronRight size={16}/></button>
      </form>
      {info && <label><Search size={14}/><input type="search" placeholder="搜索表和视图" aria-label="搜索表和视图" value={filter} onChange={e => setFilter(e.target.value)}/></label>}
      <div className="db-tree">
        {info && objects && <details key={filter} open>
          <summary title={info.path}>{fileName(info.path)}</summary>
          {["table", "view"].map(kind => {
            const group = objects.filter(item => item.kind === kind);
            return group.length ? <details key={kind} open>
              <summary>{kind === "table" ? "表" : "视图"} ({group.length})</summary>
              {group.map(({name}) => {
          const quoted = '"' + name.replaceAll('"','""') + '"';
          return <div key={name} data-active={result?.objectName === name}>
            <button disabled={!ready} title={"预览数据 · " + name} onClick={() => void run({sql:"SELECT * FROM " + quoted, label:name, objectName:name, offset:0})}>
              {kind === "view" ? <Eye size={14}/> : <Table2 size={14}/>}<span>{name}</span>
            </button>
            <button className="icon" disabled={!ready} aria-label={"表结构 " + name} title="字段结构" onClick={() => void run({sql:"PRAGMA table_info(" + quoted + ")", label:name, objectName:name, offset:0})}><Columns3 size={14}/></button>
          </div>;
              })}
            </details> : null;
          })}
        </details>}
        {!objects?.length && <p>{info ? filter ? "无匹配对象" : "暂无表或视图" : "未连接"}</p>}
      </div>
    </aside>
    <div className="db-panel">
      <header>
        <strong title={info?.path}>{info ? fileName(info.path) : "SQL"}</strong>
        <button className="pill" disabled={!canRun} onClick={() => confirm.current?.showModal()}><Pencil size={13}/>写入…</button>
        <button className="pill primary" disabled={!canRun} onClick={() => execute()} title="执行只读查询"><Play size={14}/>查询</button>
      </header>
      <textarea className="mono" aria-label="SQL 编辑器" value={sql} spellCheck={false} onChange={e => setSql(e.target.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) execute();
          }
        }}/>
      {error && <p role="alert">{error}</p>}
      <header role="status">
        <strong title={result?.sql}>{result?.label ?? "结果"}</strong>
        {busy ? "处理中…" : result && <>
          {result.write ? "影响 " + result.affected + " 行" + (result.hasMore ? " · 部分显示" : "") :
            result.rows.length ? (result.offset + 1) + "–" + (result.offset + result.rows.length) + " 行" : "0 行"}
          <span>{result.elapsedMs} ms</span>
          {!result.write && <>
            <button className="icon" disabled={!result.offset} aria-label="上一页" title="上一页" onClick={() => void run({...result,offset:Math.max(0,result.offset-result.pageSize)})}><ChevronLeft size={15}/></button>
            <button className="icon" disabled={!result.hasMore} aria-label="下一页" title="下一页" onClick={() => void run({...result,offset:result.offset+result.rows.length})}><ChevronRight size={15}/></button>
          </>}
        </>}
      </header>
      <div className="db-grid">
        {result && result.columns.length > 0 && <table>
          <thead><tr><th>#</th>{result.columns.map((c,i) => <th key={i} title={c}>{c}</th>)}</tr></thead>
          <tbody>{result.rows.map((row,i) => <tr key={i}><td>{result.offset+i+1}</td>
            {row.map((v,j) => <td key={j} title={v ?? "NULL"}>{v ?? <em>NULL</em>}</td>)}
          </tr>)}</tbody>
        </table>}
        {!busy && !error && !result && <p><ShieldCheck size={16}/>默认只读</p>}
        {result && !result.rows.length && <p>{result.write ? "执行完成" : "无结果"}</p>}
      </div>
    </div>
    <dialog ref={confirm} aria-label="确认写入">
      <strong>确认写入数据库？</strong>
      <p>{info?.path}</p><pre>{sql}</pre>
      <p>影响范围未知，执行后将立即提交，无法撤销。</p>
      <footer><button className="pill" autoFocus onClick={() => confirm.current?.close()}>取消</button>
        <button className="pill" onClick={() => { confirm.current?.close(); execute(true); }}>确认写入</button></footer>
    </dialog>
  </section>;
}
