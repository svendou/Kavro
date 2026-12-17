import { useEffect, useState } from "react";
import { Database, FilePlus2, Play, RefreshCw, ShieldCheck, Table2 } from "lucide-react";
import { request } from "./data";

type Info = { path: string; tables: string[] };
type Result = { columns: string[]; rows: string[][]; affected: number; elapsedMs: number };

export function DatabaseWorkspace() {
  const [path, setPath] = useState("");
  const [activePath, setActivePath] = useState("");
  const [info, setInfo] = useState<Info>();
  const [sql, setSql] = useState("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (!path.trim()) return;
    setBusy(true); setError("");
    try {
      const next = await request<Info>("database_inspect", { request: { path: path.trim(), readOnly: true } });
      setInfo(next); setActivePath(next.path);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const execute = async () => {
    if (!activePath || !sql.trim()) return;
    setBusy(true); setError("");
    try { setResult(await request<Result>("database_query", { request: { path: activePath, readOnly: !/^\s*(select|pragma|with)\b/i.test(sql) ? false : true }, sql, limit: 500 })); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  useEffect(() => { const saved = localStorage.getItem("kavro-database-path"); if (saved) { setPath(saved); } }, []);
  return <section className="database-workspace" aria-label="数据库工作区">
    <aside className="database-sidebar">
      <header><div><Database size={17}/><strong>数据库</strong></div><button className="icon" title="刷新对象树" aria-label="刷新对象树" onClick={open}><RefreshCw size={14}/></button></header>
      <div className="database-connect">
        <label>SQLite 文件<input value={path} placeholder="选择 .db 或 .sqlite 文件" onChange={e => setPath(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void open(); }} /></label>
        <button className="pill primary" disabled={busy || !path.trim()} onClick={() => { localStorage.setItem("kavro-database-path", path.trim()); void open(); }}>{busy ? "连接中…" : "打开数据库"}</button>
      </div>
      {info && <div className="database-tree"><div className="database-node active"><Database size={14}/><span title={info.path}>{info.path.split(/[\\/]/).pop()}</span></div>{info.tables.map(table => <div className="database-node" key={table}><Table2 size={14}/><button onClick={() => setSql("SELECT * FROM \"" + table.replaceAll("\"", "\"\"") + "\" LIMIT 200;")}>{table}</button></div>)}</div>}
      {!info && <div className="database-empty"><Database size={24}/><p>打开一个 SQLite 数据库</p><span>连接后可浏览表并运行只读查询</span></div>}
    </aside>
    <main className="database-main">
      <header className="database-toolbar"><div><span className="eyebrow">SQL EDITOR</span><strong>{activePath ? activePath.split(/[\\/]/).pop() : "未连接"}</strong></div><div className="database-actions"><span className="readonly-badge"><ShieldCheck size={13}/>默认只读</span><button className="pill primary" disabled={busy || !activePath} onClick={() => void execute()}><Play size={14}/>执行查询</button></div></header>
      <textarea className="database-editor mono" spellCheck={false} value={sql} onChange={e => setSql(e.target.value)} aria-label="SQL 编辑器" />
      {error && <p className="database-error" role="alert">{error}</p>}
      <section className="database-results" aria-label="查询结果">{result ? <><header><strong>结果</strong><span>{result.rows.length} 行 · {result.elapsedMs} ms</span></header>{result.columns.length ? <div className="database-grid"><table><thead><tr>{result.columns.map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{result.rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j} title={cell}>{cell}</td>)}</tr>)}</tbody></table></div> : <div className="database-empty">语句执行完成</div>}</> : <div className="database-empty"><FilePlus2 size={22}/><p>查询结果会显示在这里</p><span>选择左侧表或输入 SQL 后执行</span></div>}</section>
    </main>
  </section>;
}
