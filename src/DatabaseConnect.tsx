import { useEffect, useState } from "react";
import { Copy, Database, Eye, EyeOff, FolderOpen, Plug, ShieldCheck } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { request } from "./data";

export const initial = {engine:"MySQL", host:"", port:3306, database:"", user:"", name:"", path:"", disableTls:false};
export type Profile = typeof initial;
export type Credentials = Profile & {password:string};
export const caption = (p:Profile) => p.name || (p.engine === "SQLite" ? p.path.split(/[\\/]/).pop()! : p.database ? p.database + " @ " + p.host : p.host + ":" + p.port);
export type RemotePage = {
  columns: string[];
  rows: (string | null)[][];
  elapsedMs: number;
  hasMore: boolean;
  pageSize: number;
};
export const remote = (profile:Credentials, sql:string, offset=0, mode:"query"|"catalog"="query") =>
  request<RemotePage>("remote_read",{profile,sql,offset,catalog:mode==="catalog"});

export function DatabaseConnect({profile,busy,connect,cancel}:{
  profile:Profile; busy:boolean; connect:(p:Credentials,action:"test"|"save")=>Promise<void>; cancel?:()=>void;
}) {
  const [form,setForm]=useState({...profile,disableTls:profile.disableTls===true,password:""});
  const [visible,setVisible]=useState(false);
  const [copyStatus,setCopyStatus]=useState("");
  async function copyPassword(){
    if(!form.password)return;
    try {
      await writeText(form.password);
      setCopyStatus("密码已复制");
    } catch {
      setCopyStatus("复制失败，请检查剪贴板权限");
    }
  }
  useEffect(()=>{
    if(!copyStatus)return;
    const timer=window.setTimeout(()=>setCopyStatus(""),2200);
    return ()=>window.clearTimeout(timer);
  },[copyStatus]);
  function hide(){ setVisible(false); }
  useEffect(()=>{
    window.addEventListener("blur",hide);
    document.addEventListener("visibilitychange",hide);
    return ()=>{
      window.removeEventListener("blur",hide);
      document.removeEventListener("visibilitychange",hide);
    };
  },[]);
  const [message,setMessage]=useState("");
  const [failed,setFailed]=useState(false);
  const [testing,setTesting]=useState(false);
  const local=form.engine==="SQLite";
  const showDatabaseField=form.engine==="PostgreSQL" || (!!profile.database && profile.engine===form.engine);
  const [drafts,setDrafts]=useState<Record<string,Pick<Profile,"database"|"port">>>({});
  function switchEngine(engine:string){
    setDrafts({...drafts,[form.engine]:{database:form.database,port:form.port}});
    change({engine,password:"",...drafts[engine] ?? {port:engine==="PostgreSQL"?5432:3306,database:""}});
  }
  function change(values:Partial<Credentials>){
    setCopyStatus("");
    if("engine" in values || "host" in values || "port" in values) {
      hide();
      values.disableTls=false;
    }
    setMessage("");
    setForm({...form,...values});
  }
  async function submit(test:boolean){
    hide();
    setTesting(test);
    setMessage("");
    try {
      await connect(form,test?"test":"save");
      if(test){setFailed(false);setMessage("连接成功");}
    } catch(e){
      setFailed(true);
      setMessage(/server does not support TLS/i.test(String(e))
        ? "服务器不支持 TLS。请先确认网络可信，再取消勾选「使用 TLS」并重试。"
        : String(e));
    }
  }
  async function browse(){
    try {
      const path=await request<string|null>("pick_local_path",{directory:false,initialDirectory:null,title:"选择 SQLite 文件"});
      if(path) change({path});
    } catch(e){setFailed(true);setMessage(String(e));}
  }
  return <form className="db-connect" onKeyDown={e=>{
    if(e.key==="Escape" && cancel && !busy && !e.nativeEvent.isComposing) {
      e.stopPropagation();
      cancel();
    }
  }} onSubmit={e=>{
    e.preventDefault();
    void submit((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="test");
  }}>
    <fieldset disabled={busy}>
      <legend><Database size={18}/>{profile===initial?"新建连接":"连接设置"}</legend>
      <div role="radiogroup" aria-label="数据库类型" className="db-engines">
        {["MySQL","PostgreSQL","MariaDB","SQLite"].map(engine=>
          <label key={engine}>
            <input type="radio" name="engine" value={engine} checked={form.engine===engine}
              onChange={()=>switchEngine(engine)}/>
            {engine}
          </label>)}
      </div>
      <label>连接名称<input value={form.name} placeholder="可选" onChange={e=>change({name:e.target.value})}/></label>
      {local ? <div className="db-pair"><label>数据库文件<input required value={form.path} onChange={e=>change({path:e.target.value})}/></label>
        <button type="button" className="pill" onClick={()=>void browse()}><FolderOpen size={15}/>浏览</button></div> : <>
        <div className="db-pair"><label>主机<input required placeholder="db.example.com" value={form.host} onChange={e=>change({host:e.target.value.trim(),password:""})}/></label>
        <label>端口<input required type="number" min={1} max={65535} value={form.port||""} onChange={e=>change({port:Number(e.target.value),password:""})}/></label></div>
        <div className={showDatabaseField ? "db-pair db-account" : ""}>
          {showDatabaseField &&
            <label>{form.engine==="PostgreSQL"?"数据库":"默认库（可选）"}<input required={form.engine==="PostgreSQL"} value={form.database} onChange={e=>change({database:e.target.value})}/></label>}
          <label>用户名<input required autoComplete="username" value={form.user} onChange={e=>change({user:e.target.value})}/></label>
        </div>
        <div className="db-password">
          <label>密码<input type={visible?"text":"password"} autoComplete="off" spellCheck={false} placeholder="仅当前会话" value={form.password} onChange={e=>change({password:e.target.value})}/></label>
          <button type="button" className="icon db-toggle" aria-label={visible?"隐藏密码":"显示密码"}
            title={visible?"隐藏密码":"显示密码"} onClick={()=>setVisible(value=>!value)}>
            {visible?<EyeOff size={16}/>:<Eye size={16}/>}
          </button>
          <button type="button" className="icon" title="复制密码" aria-label="复制密码"
            disabled={!form.password} onClick={()=>void copyPassword()}><Copy size={16}/></button>
          <span role="status">{copyStatus}</span>
        </div>
        <label className="db-tls"><input type="checkbox" checked={!form.disableTls}
          onChange={e=>change({disableTls:!e.target.checked})}/><ShieldCheck size={14}/>使用 TLS 并验证服务器证书</label>
        {form.disableTls && <output role="alert">连接未加密，登录信息和数据可能被截获。仅在可信网络中使用。</output>}
      </>}
      {message && <output role={failed?"alert":"status"}>{message}</output>}
      <footer><button className="pill" value="test"><Plug size={14}/>{busy && testing?"测试中…":"测试连接"}</button>
        {cancel && <button type="button" className="pill" onClick={cancel}>取消</button>}
        <button className="pill primary">{busy && !testing?"连接中…":"保存并连接"}</button></footer>
    </fieldset>
  </form>;
}
