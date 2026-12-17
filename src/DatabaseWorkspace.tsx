import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Columns3, Database, Eye, Plus, Pencil, Play, RefreshCw, Search, ShieldCheck, Table2, Unplug } from "lucide-react";
import { createPortal } from "react-dom";
import {DatabaseConnect, caption, initial, remote, type Profile, type Credentials, type RemotePage} from "./DatabaseConnect";
import { request } from "./data";
import "./styles/database.css";

type DatabaseInfo = { path: string; objects: {name: string; kind: string}[]; databases?: string[] };
type QueryResult = RemotePage & { affected?: number };
type Preview = { sql: string; label: string; objectName?: string; offset: number; write?: boolean };
const savedKey = "kavro-db-profiles";
async function catalogRows(profile:Credentials,sql:string){
  const rows:RemotePage["rows"]=[];
  for(;;){
    const page=await remote(profile,sql,rows.length,"catalog");
    rows.push(...page.rows);
    if(!page.hasMore || !page.rows.length) return rows;
  }
}

async function discover(p:Credentials):Promise<DatabaseInfo>{
  if(p.engine==="SQLite") return inspect(p.path);
  if(!p.database && (p.engine==="MySQL" || p.engine==="MariaDB")){
    const rows=await catalogRows(p,"SELECT schema_name FROM information_schema.schemata");
    const databases=rows.flatMap(([name])=>name ? [name] : []);
    return {path:caption(p),objects:[],databases};
  }
  const scope=p.engine==="PostgreSQL"?"current_schema()":"DATABASE()";
  const sql="SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = "+scope;
  const objects:DatabaseInfo["objects"]=[];
  for(const [name,type] of await catalogRows(p,sql)){
    if(name!==null) objects.push({name,kind:type==="VIEW"?"view":"table"});
  }
  return {path:caption(p),objects};
}
const inspect = (path: string) => request<DatabaseInfo>("database_inspect", { request: { path, readOnly: true } });

export function DatabaseWorkspace({sidebar}:{sidebar:HTMLDivElement|null}) {
  const [profiles,setProfiles]=useState<Profile[]>(()=>{
    try {const saved=JSON.parse(localStorage.getItem(savedKey)??"[]");return Array.isArray(saved)?saved:[];}catch{return [];}
  });
  const [editing,setEditing]=useState<Profile|undefined>(initial);
  const [active,setActive]=useState<Credentials>();
  const [server,setServer]=useState<Credentials>();
  const local=active?.engine==="SQLite";
  const [info, setInfo] = useState<DatabaseInfo>();
  const [filter, setFilter] = useState("");
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<QueryResult & Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const databases = info?.databases?.filter(name=>name.toLowerCase().includes(filter.trim().toLowerCase()));
  const objects = info?.objects.filter(o => o.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const ready = !busy && info && active && !editing;
  const canRun = ready && !!sql.trim();

  async function connect(profile:Credentials,action:"test"|"save"|"refresh") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if(action==="test" && profile.engine!=="SQLite"){
        await remote(profile,"SELECT 1");
        return;
      }
      const next=await discover(profile);
      if(action==="test")return;
      if(action==="save"){
        const {password,...safe}=profile;
        const saved=[safe,...profiles.filter(p=>p!==editing && JSON.stringify(p)!==JSON.stringify(safe))];
        localStorage.setItem(savedKey,JSON.stringify(saved));
        setProfiles(saved);
      }
      setServer(next.databases ? profile : undefined);
      setActive(profile);
      setEditing(undefined);
      setResult(undefined);
      setFilter("");
      setInfo(next);
    } finally {
      setBusy(false);
    }
  }

  async function selectDatabase(database:string){
    if(!server || busy || editing) return;
    setBusy(true);
    setError("");
    try {
      const target={...server,database};
      const next=database ? await discover(target) : await discover(server);
      setActive(target);
      setInfo(database ? {...next,databases:info?.databases} : next);
      setFilter("");
      setResult(undefined);
    } catch(e){setError(String(e));}
    finally{setBusy(false);}
  }

  async function run({sql, label, objectName, offset, write = false}: Preview) {
    if (!ready || !info) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const data = !local ? await remote(active!,sql,offset) : await request<QueryResult>("database_query", {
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
    {sidebar && createPortal(<aside>
      <header><Database size={16}/><strong>数据库</strong>
        <button className="icon" title="刷新对象" aria-label="刷新对象" disabled={!ready} onClick={() => server ? void selectDatabase(active!.database) : active && void connect(active,"refresh").catch(e=>setError(String(e)))}><RefreshCw size={15}/></button>
      </header>
      <button className="pill" disabled={busy} onClick={()=>setEditing(initial)}><Plus size={15}/>新建连接</button>
      <div className="db-profiles">
        {profiles.map((p,i)=><button key={i} disabled={busy} onClick={()=>setEditing(p)} title={caption(p)}>
          <Database size={14}/><span>{caption(p)}</span><small>{p.engine}</small>
        </button>)}
      </div>
      {server && active?.database && <button className="pill" disabled={!ready} onClick={()=>void selectDatabase("")}><ChevronLeft size={14}/>切换数据库</button>}
      {info && <label><Search size={14}/><input type="search" placeholder={server && !active?.database?"搜索数据库":"搜索表和视图"} aria-label="搜索对象" value={filter} onChange={e => setFilter(e.target.value)}/></label>}
      <div className="db-tree">
        {info && objects && <details key={filter} open>
          <summary title={info.path}>{server && active?.database || active && caption(active)}</summary>
          {!active?.database && databases?.map(name=>
            <div key={name}><button disabled={!ready} title={name} onClick={()=>void selectDatabase(name)}><Database size={14}/><span>{name}</span><ChevronRight size={14}/></button></div>)}
          {["table", "view"].map(kind => {
            const group = objects.filter(item => item.kind === kind);
            return group.length ? <details key={kind} open>
              <summary>{kind === "table" ? "表" : "视图"} ({group.length})</summary>
              {group.map(({name}) => {
          const quote = local || active?.engine==="PostgreSQL" ? '"' : String.fromCharCode(96);
          const quoted = quote + name.replaceAll(quote,quote+quote) + quote;
          return <div key={name} data-active={result?.objectName === name}>
            <button disabled={!ready} title={"预览数据 · " + name} onClick={() => void run({sql:"SELECT * FROM " + quoted, label:name, objectName:name, offset:0})}>
              {kind === "view" ? <Eye size={14}/> : <Table2 size={14}/>}<span>{name}</span>
            </button>
            {local && <button className="icon" disabled={!ready} aria-label={"表结构 " + name} title="字段结构" onClick={() => void run({sql:"PRAGMA table_info(" + quoted + ")", label:name, objectName:name, offset:0})}><Columns3 size={14}/></button>}
          </div>;
              })}
            </details> : null;
          })}
        </details>}
        {server && !active?.database
          ? !databases?.length && <p>{filter ? "无匹配数据库" : "没有可见数据库"}</p>
          : !objects?.length && <p>{info ? filter ? "无匹配对象" : "暂无表或视图" : "未连接"}</p>}
      </div>
    </aside>,sidebar)}
    {editing ? <DatabaseConnect key={profiles.indexOf(editing)} profile={editing} connect={connect} busy={busy} cancel={active?()=>setEditing(undefined):undefined}/> : <div className="db-panel">
      <header>
        <strong title={info?.path}>{active && caption(server ?? active)}{server && active?.database && " / " + active.database}</strong>
        <button className="icon" title="断开连接" aria-label="断开连接" disabled={busy} onClick={()=>{setServer(undefined);setActive(undefined);setInfo(undefined);setResult(undefined);setEditing(initial);}}><Unplug size={15}/></button>
        {local && <button className="pill" disabled={!canRun} onClick={() => confirm.current?.showModal()}><Pencil size={13}/>写入…</button>}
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
    </div>}
    <dialog ref={confirm} aria-label="确认写入">
      <strong>确认写入数据库？</strong>
      <p>{info?.path}</p><pre>{sql}</pre>
      <p>影响范围未知，执行后将立即提交，无法撤销。</p>
      <footer><button className="pill" autoFocus onClick={() => confirm.current?.close()}>取消</button>
        <button className="pill" onClick={() => { confirm.current?.close(); execute(true); }}>确认写入</button></footer>
    </dialog>
  </section>;
}
