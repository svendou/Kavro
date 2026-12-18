import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Columns3, Database, Eye, Plus, Pencil, Play, RefreshCw, Search, ShieldCheck, Table2, Unplug, Copy as CopyIcon, Download, FileJson, FileSpreadsheet, Plug, Save, X, Trash2, Server, Braces, FileCode2, Boxes, HardDrive, Globe2, Layers3 } from "lucide-react";
import { createPortal } from "react-dom";
import {DatabaseConnect, caption, initial, remote, previewOnly, type Profile, type Credentials, type RemotePage} from "./DatabaseConnect";
import { request } from "./data";
import "./styles/database.css";

type DatabaseInfo = { path: string; objects: {name: string; kind: string}[]; databases?: string[] };
type QueryResult = RemotePage & { affected?: number };
type Preview = { sql: string; label: string; objectName?: string; offset: number; write?: boolean };
type WorkspaceTab = { id:string; kind:"query"|"table"; label:string; objectName?:string; sql:string; offset:number; result?:QueryResult & Preview };
import {cleanProfiles,savedKey,ports,driver,recoverProfiles,type SshSessionOption} from "./dbProfiles";
import {updateConfig} from "./settings";
const databaseCategories: Record<string, string[]> = {
  "常用": ["MySQL", "PostgreSQL", "SQL Server", "Oracle", "MariaDB"],
  "兼容数据库": ["TiDB", "OceanBase (MySQL)", "Aurora MySQL", "Aurora PostgreSQL", "CockroachDB", "YugabyteDB YSQL", "PolarDB MySQL"],
  "轻量数据库": ["SQLite", "Redis", "Valkey", "KeyDB", "MongoDB"],
  "分析与搜索": ["ClickHouse", "Elasticsearch", "OpenSearch"],
};
const engineFamily: Record<string, {family:string; tone:string; icon:typeof Database}> = {
  "MySQL": {family:"关系型", tone:"mysql", icon:Database}, "PostgreSQL": {family:"关系型", tone:"postgres", icon:Braces},
  "SQL Server": {family:"关系型", tone:"sqlserver", icon:Server}, "Oracle": {family:"关系型", tone:"oracle", icon:Layers3},
  "MariaDB": {family:"关系型", tone:"maria", icon:Database}, "TiDB": {family:"分布式", tone:"tidb", icon:Boxes},
  "OceanBase (MySQL)": {family:"分布式", tone:"oceanbase", icon:Boxes}, "Aurora MySQL": {family:"云数据库", tone:"aurora", icon:Globe2},
  "Aurora PostgreSQL": {family:"云数据库", tone:"aurora", icon:Globe2}, "CockroachDB": {family:"分布式", tone:"cockroach", icon:Globe2},
  "YugabyteDB YSQL": {family:"分布式", tone:"yugabyte", icon:Globe2}, "PolarDB MySQL": {family:"云数据库", tone:"polardb", icon:Globe2},
  "SQLite": {family:"本地文件", tone:"sqlite", icon:FileCode2}, "Redis": {family:"键值", tone:"redis", icon:HardDrive},
  "Valkey": {family:"键值", tone:"valkey", icon:HardDrive}, "KeyDB": {family:"键值", tone:"keydb", icon:HardDrive},
  "MongoDB": {family:"文档型", tone:"mongo", icon:Braces}, "ClickHouse": {family:"分析型", tone:"clickhouse", icon:Boxes},
  "Elasticsearch": {family:"搜索", tone:"elastic", icon:Search}, "OpenSearch": {family:"搜索", tone:"opensearch", icon:Search},
};
function engineDetails(engine:string) { return engineFamily[engine] ?? {family:"数据库", tone:"default", icon:Database}; }
async function catalogRows(profile:Credentials,sql:string){
  const rows:RemotePage["rows"]=[];
  for(;;){
    const page=await remote(profile,sql,rows.length,"catalog");
    rows.push(...page.rows);
    if(!page.hasMore || !page.rows.length) return rows;
  }
}

function browse(profile:Credentials,object?:string){
  return request<RemotePage>("remote_read",{profile:{...profile,engine:driver(profile.engine)},object,sql:"",offset:0});
}
async function discover(p:Credentials):Promise<DatabaseInfo>{
  if(p.engine==="SQLite") return inspect(p.path);
  if(previewOnly(p.engine)){
    const names=(await browse(p)).rows.flatMap(([name])=>name===null?[]:[name]);
    if(!p.database && p.engine==="MongoDB")return {path:caption(p),objects:[],databases:names};
    return {path:caption(p),objects:names.map(name=>({name,kind:"table"}))};
  }
  if(!p.database && ["MySQL","MariaDB","TiDB"].includes(driver(p.engine))){
    const rows=await catalogRows(p,"SELECT schema_name FROM information_schema.schemata");
    const databases=rows.flatMap(([name])=>name ? [name] : []);
    return {path:caption(p),objects:[],databases};
  }
  const scope=driver(p.engine)==="PostgreSQL"?"current_schema()":"DATABASE()";
  const sql="SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = "+scope;
  const objects:DatabaseInfo["objects"]=[];
  for(const [name,type] of await catalogRows(p,sql)){
    if(name!==null) objects.push({name,kind:type==="VIEW"?"view":"table"});
  }
  return {path:caption(p),objects};
}
const inspect = (path: string) => request<DatabaseInfo>("database_inspect", { request: { path, readOnly: true } });

export function DatabaseWorkspace({sidebar,sessions}:{sidebar:HTMLDivElement|null;sessions:SshSessionOption[]}) {
  function loadProfiles(){
    const raw=localStorage.getItem(savedKey)??"[]";
    try{return recoverProfiles(JSON.parse(raw));}catch{return recoverProfiles(null);}
  }
  const [profiles,setProfiles]=useState<Profile[]>(loadProfiles);
  const [search,setSearch]=useState("");
  const [databaseCategory,setDatabaseCategory]=useState("常用");
  useEffect(()=>{
    const reload=()=>{setProfiles(loadProfiles());setEditing(undefined);};
    window.addEventListener("kavro-config-restored",reload);
    return ()=>window.removeEventListener("kavro-config-restored",reload);
  },[]);
  const [editing,setEditing]=useState<Profile>();
  const editor=useRef<HTMLDialogElement>(null);
  const picker=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(editing) editor.current?.showModal();
    else editor.current?.close();
  },[editing]);
  function openPicker(){
    setSearch("");
    if(!busy)picker.current?.showModal();
  }
  const deleteConfirm=useRef<HTMLDialogElement>(null);
  const [pendingDelete,setPendingDelete]=useState<string>();
  async function deleteProfile(id:string){
    const next=profiles.filter(p=>p.id!==id);
    updateConfig({[savedKey]:cleanProfiles(next)});
    setProfiles(next);
    if(editing?.id===id)setEditing(undefined);
    try { await request("forget_db_credential",{profile:id}); } catch {}
    setPendingDelete(undefined);
  }
  function requestDelete(id:string){
    setPendingDelete(id);
    deleteConfirm.current?.showModal();
  }
  const [active,setActive]=useState<Credentials>();
  const [server,setServer]=useState<Credentials>();
  const local=active?.engine==="SQLite";
  const preview=active && previewOnly(active.engine);
  const groupName=active && ({MongoDB:"集合",Redis:"键",Elasticsearch:"索引",OpenSearch:"索引"} as Record<string,string>)[driver(active.engine)] || "表";
  const [info, setInfo] = useState<DatabaseInfo>();
  const [filter, setFilter] = useState("");
  const [tabs,setTabs]=useState<WorkspaceTab[]>([{id:"query-1",kind:"query",label:"SQL 查询",sql:"",offset:0}]);
  const [activeTabId,setActiveTabId]=useState("query-1");
  const [writeMode, setWriteMode] = useState(false);
  const activeTab=tabs.find(tab=>tab.id===activeTabId) ?? tabs[0];
  const sql=activeTab?.sql ?? "";
  const result=activeTab?.result;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const databases = info?.databases?.filter(name=>name.toLowerCase().includes(filter.trim().toLowerCase()));
  const objects = info?.objects.filter(o => o.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const ready = !busy && info && active && !editing;
  const canRun = ready && !!sql.trim();
  function updateActiveTab(patch:Partial<WorkspaceTab>){
    setTabs(current=>current.map(tab=>tab.id===activeTabId?{...tab,...patch}:tab));
  }
  function createQueryTab(){
    const id="query-"+Date.now().toString(36);
    setTabs(current=>[...current,{id,kind:"query",label:"SQL 查询",sql:"",offset:0}]);
    setActiveTabId(id);
  }
  function closeTab(id:string){
    if(tabs.length===1)return;
    const index=tabs.findIndex(tab=>tab.id===id);
    const next=tabs.filter(tab=>tab.id!==id);
    setTabs(next);
    if(id===activeTabId)setActiveTabId(next[Math.max(0,index-1)]?.id ?? next[0].id);
  }
  function openTableTab(name:string,kind:"table"|"view"){
    if(!active)return;
    const id="table-"+active.id+"-"+name;
    const existing=tabs.find(tab=>tab.id===id);
    if(existing){
      setActiveTabId(id);
      return;
    }
    setTabs(current=>[...current,{id,kind:"table",label:name,objectName:name,sql:"",offset:0}]);
    setActiveTabId(id);
  }

  async function connect(profile:Credentials,action:"test"|"save"|"saveOnly"|"refresh") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let effective={...profile};
      if(!effective.password && effective.id){
        try {
          const stored=await request<string | null>("read_db_credential",{profile:effective.id,background:true});
          if(stored) effective={...effective,password:stored};
        } catch {}
      }
      const [safe]=cleanProfiles([effective]);
      const remember=effective.rememberPassword!==false;
      if(action==="saveOnly"){
        const saved=[safe,...profiles.filter(p=>p.id!==editing?.id && p.id!==safe.id)];
        updateConfig({[savedKey]:cleanProfiles(saved)});
        setProfiles(saved);
        if(remember && effective.password) await request("save_db_credential",{profile:safe.id,secret:effective.password});
        if(!remember) await request("forget_db_credential",{profile:safe.id});
        setEditing(undefined);
        return;
      }
      if(action==="test" && effective.engine!=="SQLite" && !previewOnly(effective.engine)){
        await remote(effective,"SELECT 1");
        return;
      }
      const next=await discover(effective);
      if(action==="test")return;
      if(action==="save"){
        const saved=[safe,...profiles.filter(p=>p.id!==editing?.id && p.id!==safe.id)];
        updateConfig({[savedKey]:cleanProfiles(saved)});
        setProfiles(saved);
        if(remember && effective.password) await request("save_db_credential",{profile:safe.id,secret:effective.password});
        if(!remember) await request("forget_db_credential",{profile:safe.id});
      }
      setServer(next.databases ? effective : undefined);
      setActive(effective);
      setEditing(undefined);
      updateActiveTab({result:undefined});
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
      updateActiveTab({result:undefined});
    } catch(e){setError(String(e));}
    finally{setBusy(false);}
  }

  async function run({sql, label, objectName, offset, write = false}: Preview, tabId=activeTabId) {
    if (!ready || !info) return;
    setBusy(true);
    setError("");
    setTabs(current=>current.map(tab=>tab.id===tabId?{...tab,result:undefined,sql,offset}:tab));
    try {
      const data = preview ? await browse(active!,objectName) : write && !local ? await request<QueryResult>("remote_execute", {
        profile: {...active!,engine:driver(active!.engine)}, sql
      }) : !local ? await remote(active!,sql,offset) : await request<QueryResult>("database_query", {
        request: { path: info.path, readOnly: !write }, sql, limit: 100, offset
      });
      setTabs(current=>current.map(tab=>tab.id===tabId?{...tab,result:{...data, sql, label, objectName, offset, write},sql,offset}:tab));
      if (write && local) {
        try { setInfo(await inspect(info.path)); }
        catch (e) { setError("写入已完成，对象刷新失败 " + String(e)); }
      }
      if (write && !local) {
        try { setInfo(await discover(active!)); }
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
  async function copyResult(){ if(!result)return; await navigator.clipboard.writeText(JSON.stringify({columns:result.columns,rows:result.rows},null,2)); }
  function exportResult(format:"json"|"csv"){
    if(!result)return;
    const text=format==="json"?JSON.stringify({columns:result.columns,rows:result.rows},null,2):[result.columns.join("\t"),...result.rows.map(row=>row.map(value=>String(value??"")).join("\t"))].join("\n");
    const url=URL.createObjectURL(new Blob([text],{type:format==="json"?"application/json":"text/csv"}));
    const link=document.createElement("a"); link.href=url; link.download="kavro-result."+format; link.click(); URL.revokeObjectURL(url);
  }
  return <section className="db-workspace" aria-label="数据库工作区" aria-busy={busy}>
    {sidebar && createPortal(<aside>
      <header><Database size={16}/><strong>数据库</strong>
        <button className="icon" disabled={busy} title="新建连接" aria-label="新建连接" onClick={openPicker}><Plus size={16}/></button>
        <button className="icon" title="刷新对象" aria-label="刷新对象" disabled={!ready} onClick={() => server ? void selectDatabase(active!.database) : active && void connect(active,"refresh").catch(e=>setError(String(e)))}><RefreshCw size={15}/></button>
      </header>
      <div className="db-profiles">
        {profiles.map(p=><div className="db-profile-row" key={p.id}><button className="db-profile-main" disabled={busy} onClick={()=>setEditing(p)} title={caption(p)}><Database size={14}/><span>{caption(p)}</span><small>{p.engine}</small></button><button className="icon" disabled={busy} title="快捷连接" aria-label="快捷连接" onClick={()=>void connect({...p,password:""},"save").catch(e=>setError(String(e)))}><Plug size={14}/></button><button className="icon" disabled={busy} title="复制连接" aria-label="复制连接" onClick={()=>{const copy={...p,id:"",name:p.name?p.name+" 副本":"副本"}; const [safe]=cleanProfiles([copy]); const next=[safe,...profiles]; updateConfig({[savedKey]:cleanProfiles(next)}); setProfiles(next);}}><CopyIcon size={14}/></button><button className="icon" disabled={busy} title="删除连接" aria-label="删除连接" onClick={()=>requestDelete(p.id)}><Trash2 size={14}/></button></div>)}      </div>      {server && active?.database && <button className="pill" disabled={!ready} onClick={()=>void selectDatabase("")}><ChevronLeft size={14}/>切换数据库</button>}
      {info && <label><Search size={14}/><input type="search" placeholder={server && !active?.database?"搜索数据库":"搜索表和视图"} aria-label="搜索对象" value={filter} onChange={e => setFilter(e.target.value)}/></label>}
      <div className="db-tree">
        {info && objects && <details key={filter} open>
          <summary title={info.path}>{server && active?.database || active && caption(active)}</summary>
          {!active?.database && databases?.map(name=>
            <div key={name}><button disabled={!ready} title={name} onClick={()=>void selectDatabase(name)}><Database size={14}/><span>{name}</span><ChevronRight size={14}/></button></div>)}
          {["table", "view"].map(kind => {
            const group = objects.filter(item => item.kind === kind);
            return group.length ? <details key={kind} open>
              <summary>{kind === "table" ? groupName : "视图"} ({group.length})</summary>
              {group.map(({name}) => {
          const quote = local || (active && driver(active.engine)==="PostgreSQL") ? '"' : String.fromCharCode(96);
          const quoted = quote + name.replaceAll(quote,quote+quote) + quote;
          return <div key={name} data-active={result?.objectName === name}>
            <button disabled={!ready} title={"打开数据 · " + name} onClick={() => {openTableTab(name,kind as "table"|"view"); const id="table-"+active!.id+"-"+name; void run({sql:"SELECT * FROM " + quoted, label:name, objectName:name, offset:0},id);}}>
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
    <dialog ref={picker} className="db-picker" aria-label="选择数据库类型">
      <header className="db-picker-head"><div><span className="eyebrow">DATABASE CONNECTION</span><h3>新建连接</h3></div><button className="icon" aria-label="关闭" title="关闭" onClick={()=>picker.current?.close()}><X size={16}/></button></header>
      <div className="db-picker-body">
        <nav className="db-picker-categories" aria-label="数据库分类">
          {Object.keys(databaseCategories).map(category=><button type="button" key={category} aria-pressed={databaseCategory===category} onClick={()=>setDatabaseCategory(category)}>{category}<span>{databaseCategories[category].length}</span></button>)}
        </nav>
        <section className="db-picker-content">
          <div className="db-picker-toolbar"><Search size={15}/><input type="search" autoFocus placeholder="搜索类型" aria-label="搜索数据库类型" value={search} onChange={e=>setSearch(e.target.value)}/><span>{(search.trim()?Object.values(databaseCategories).flat():databaseCategories[databaseCategory]).filter(e=>e.toLowerCase().includes(search.trim().toLowerCase())).length} 种</span></div>
          <div className="db-picker-grid">
            {(search.trim()?Object.values(databaseCategories).flat():databaseCategories[databaseCategory]).filter(engine=>engine.toLowerCase().includes(search.trim().toLowerCase())).map(engine=>{
              const port=ports[engine];
              const meta=engineDetails(engine);
              const Icon=meta.icon;
              return <button type="button" className="db-engine-card" key={engine} onClick={()=>{
                picker.current?.close();
                setEditing({...initial,engine,port,database:driver(engine)==="PostgreSQL"?"postgres":driver(engine)==="Redis"?"0":""});
              }}><span className={"db-engine-icon tone-" + meta.tone}><Icon size={18}/></span><span className="db-engine-copy"><strong>{engine}</strong><small>{meta.family} · {port ? ("默认端口 " + port) : "本地文件"}</small></span><ChevronRight size={15}/></button>;
            })}
            {!(search.trim()?Object.values(databaseCategories).flat():databaseCategories[databaseCategory]).some(engine=>engine.toLowerCase().includes(search.trim().toLowerCase())) && <p className="db-picker-empty">没有匹配的数据库类型</p>}
          </div>
        </section>
      </div>
      <footer className="db-picker-footer"><span>数据库连接</span><button className="pill" onClick={()=>picker.current?.close()}>取消</button></footer>
    </dialog>
    <dialog ref={editor} className="db-edit" aria-label="连接设置" onCancel={e=>{
      e.preventDefault();
      if(!busy)setEditing(undefined);
    }}>
      {editing && <DatabaseConnect sessions={sessions} profile={editing} connect={connect} busy={busy} cancel={()=>setEditing(undefined)}/>}
    </dialog>
    {!active ? <div className="db-idle"><Database size={28}/><p>未连接</p><button className="pill" onClick={openPicker}><Plus size={15}/>新建连接</button></div> : <div className="db-panel">
      <nav className="db-workspace-tabs" aria-label="数据库工作区标签"><div>{tabs.map(tab=><button type="button" key={tab.id} className={tab.id===activeTabId?"active":""} onClick={()=>setActiveTabId(tab.id)}><span>{tab.kind==="table"?<Table2 size={13}/>:<FileCode2 size={13}/>} {tab.label}</span>{tabs.length>1 && <X size={13} aria-hidden="true" onClick={event=>{event.stopPropagation();closeTab(tab.id)}}/>}</button>)}</div><button type="button" className="icon" title="新建查询" aria-label="新建查询" onClick={createQueryTab}><Plus size={15}/></button></nav>
      <header className="db-panel-toolbar">
        <strong title={info?.path}>{active && caption(server ?? active)}{server && active?.database && " / " + active.database}</strong>
        <button className="icon" title="断开连接" aria-label="断开连接" disabled={busy} onClick={()=>{setServer(undefined);setActive(undefined);setInfo(undefined);updateActiveTab({result:undefined});setEditing(undefined);}}><Unplug size={15}/></button>
        {local && <button className="pill" disabled={!canRun} onClick={() => confirm.current?.showModal()}><Pencil size={13}/>写入…</button>}
        {!preview && <label className="db-write-toggle"><input type="checkbox" checked={writeMode} onChange={e=>setWriteMode(e.target.checked)}/>写入模式</label>}
        {!preview && <button className="pill primary" disabled={!canRun} onClick={() => writeMode ? confirm.current?.showModal() : execute()} title={writeMode ? "确认执行写入" : "执行只读查询"}>{writeMode ? <Save size={14}/> : <Play size={14}/>} {writeMode ? "执行写入" : "查询"}</button>}
      </header>
      {!preview && <section className="db-query-editor" aria-label="SQL 查询编辑器"><div className="db-query-editor-head"><span><FileCode2 size={14}/>SQL 查询</span><small>{active?.database || "当前连接"}</small></div><textarea className="mono" aria-label="SQL 编辑器" value={sql} spellCheck={false} onChange={e => updateActiveTab({sql:e.target.value})}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) execute();
          }
        }}/></section>}
      {error && <p role="alert">{error}</p>}
      <section className="db-result-panel"><header className="db-result-toolbar" role="status">
        <strong title={result?.sql}>{result?.label ?? "结果"}</strong>
        {busy ? "处理中…" : result && <>
          {result.write ? "影响 " + result.affected + " 行" + (result.hasMore ? " · 部分显示" : "") :
            result.rows.length ? (result.offset + 1) + "–" + (result.offset + result.rows.length) + " 行" : "0 行"}
          <span>{result.elapsedMs} ms</span>
          {!result.write && result.rows.length > 0 && <><button className="icon" aria-label="复制结果" title="复制结果 JSON" onClick={()=>void copyResult()}><CopyIcon size={15}/></button><button className="icon" aria-label="导出 JSON" title="导出 JSON" onClick={()=>exportResult("json")}><FileJson size={15}/></button><button className="icon" aria-label="导出 CSV" title="导出 CSV" onClick={()=>exportResult("csv")}><FileSpreadsheet size={15}/></button></>}
          {!result.write && !preview && <>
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
        {!busy && !error && !result && <p className="db-empty-result"><ShieldCheck size={16}/><span><strong>准备就绪</strong><small>尚未运行查询</small></span></p>}
        {result && !result.rows.length && <p>{result.write ? "执行完成" : "无结果"}</p>}
      </div></section>
    </div>}
    <dialog ref={confirm} className="db-confirm" aria-label="确认写入">
      <strong>确认写入数据库？</strong>
      <p>{info?.path}</p><pre>{sql}</pre>
      <p>影响范围未知，执行后将立即提交，无法撤销。</p>
      <footer><button className="pill" autoFocus onClick={() => confirm.current?.close()}>取消</button>
        <button className="pill" onClick={() => { confirm.current?.close(); execute(true); }}>确认写入</button></footer>
    </dialog>
    <dialog ref={deleteConfirm} className="db-confirm" aria-label="确认删除连接">
      <strong>删除连接？</strong>
      <p>{pendingDelete ? caption(profiles.find(profile=>profile.id===pendingDelete) ?? profiles[0]) : ""}</p>
      <p>连接配置会被删除，系统钥匙串中的密码也会清除。</p>
      <footer><button className="pill" autoFocus onClick={() => {deleteConfirm.current?.close();setPendingDelete(undefined);}}>取消</button>
        <button className="pill danger" onClick={() => {deleteConfirm.current?.close();if(pendingDelete)void deleteProfile(pendingDelete);}}>删除</button></footer>
    </dialog>
  </section>;
}
