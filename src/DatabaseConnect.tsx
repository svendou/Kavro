import { useEffect, useState } from "react";
import { Copy, Database, Eye, EyeOff, FolderOpen, Plug, ShieldCheck } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { request } from "./data";

import {driver,type SshSessionOption} from "./dbProfiles";
export const initial = {id:"",authSource:"",engine:"MySQL", host:"localhost", port:3306, database:"", user:"", name:"", path:"", disableTls:true,timeout:20,sshHost:"",proxyHost:"",proxyPort:8080,proxyUser:"",proxyPassword:""};export type Profile = typeof initial;
export type Credentials = Profile & {password:string;session?:string;rememberPassword?:boolean};
export const previewOnly=(engine:string)=>["Redis","MongoDB","Oracle","SQL Server","ClickHouse","Elasticsearch","OpenSearch"].includes(driver(engine));
const privateHost=(host:string)=>{
  const value=host.trim().toLowerCase();
  if(value==="localhost" || value==="127.0.0.1" || value==="::1" || value==="[::1]")return true;
  const parts=value.replace(/^\[/,"").replace(/\]$/,"").split(".");
  if(parts.length!==4 || parts.some(part=>!/^\d+$/.test(part)))return false;
  const [a,b]=parts.map(Number);
  return a===10 || (a===172 && b>=16 && b<=31) || (a===192 && b===168);
};
export const caption = (p:Profile) => p.name || (p.engine === "SQLite" ? p.path.split(/[\\/]/).pop()! : p.database ? p.database + " @ " + p.host : p.host + ":" + p.port);
export type RemotePage = {
  columns: string[];
  rows: (string | null)[][];
  elapsedMs: number;
  hasMore: boolean;
  pageSize: number;
};
export const remote = (profile:Credentials, sql:string, offset=0, mode:"query"|"catalog"="query") =>
  request<RemotePage>("remote_read",{profile:{...profile,engine:driver(profile.engine)},sql,offset,catalog:mode==="catalog"});

export function DatabaseConnect({profile,busy,connect,cancel,sessions}:{
  sessions:SshSessionOption[];
  profile:Profile; busy:boolean; connect:(p:Credentials,action:"test"|"save"|"saveOnly")=>Promise<void>; cancel?:()=>void;
}) {
  const [form,setForm]=useState({...profile,disableTls:profile.disableTls===true,password:""});
  const [rememberPassword,setRememberPassword]=useState(true);
  const [tlsTouched,setTlsTouched]=useState(Boolean(profile.id));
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
  useEffect(()=>{
    let mounted=true;
    if(!profile.id)return;
    void request<string | null>("read_db_credential",{profile:profile.id,background:true})
      .then(secret=>{ if(mounted && secret) setForm(value=>({...value,password:secret})); })
      .catch(()=>{});
    return ()=>{mounted=false;};
  },[profile.id]);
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
  const engine=driver(form.engine);
  const requiredDb=["Oracle","PostgreSQL"].includes(engine);
  const [tab,setTab]=useState("常规");
  const tabs=["常规","高级",...(!["Elasticsearch","OpenSearch"].includes(engine)?["数据库"]:[]),"SSL",
    ...(["MySQL","TiDB","MariaDB","PostgreSQL","Redis","SQL Server"].includes(engine)?["SSH","HTTP"]:
      ["Elasticsearch","OpenSearch","ClickHouse"].includes(engine)?["HTTP"]:[])];
  function change(values:Partial<Credentials>){
    setCopyStatus("");
    setMessage("");
    if("disableTls" in values)setTlsTouched(true);
    const next={...form,...values};
    if("host" in values && !profile.id && !tlsTouched)next.disableTls=privateHost(String(values.host ?? ""));
    setForm(next);
  }
  async function submit(mode:"test"|"connect"|"saveOnly"){
    const test=mode==="test";
    hide(); setTesting(test); setMessage("");
    try {
      if(mode!=="saveOnly" && !local && (!form.host || !form.port || (!form.user && !["Redis","MongoDB","Elasticsearch","OpenSearch","ClickHouse"].includes(engine)))){setTab("常规"); throw Error("请检查主机、端口和用户名");}
      if(mode!=="saveOnly" && requiredDb && !form.database.trim()){setTab("数据库"); throw Error(engine==="Oracle"?"请输入服务名":"请填写初始数据库");}
      const session=form.sshHost?sessions.find(s=>s.id===form.sshHost)?.session:undefined;
      if(form.sshHost && !session)throw Error("请先连接选中的 SSH 资产");
      await connect({...form,session,rememberPassword},mode==="saveOnly"?"saveOnly":test?"test":"save");
      if(test){setFailed(false);setMessage("连接成功");}
    } catch(e){ setFailed(true); setMessage(/server does not support TLS/i.test(String(e))?"服务器不支持 TLS。请先确认网络可信，再取消勾选「使用 TLS」并重试。":String(e)); }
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
    const mode=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    void submit(mode==="test"?"test":mode==="saveOnly"?"saveOnly":"connect");
  }}>
    <fieldset disabled={busy}>
      <legend><Database size={18}/>{profile.engine} 连接</legend>
      {!local && <nav className="db-tabs">{tabs.map(t=><button type="button" key={t} aria-pressed={tab===t} onClick={()=>{hide();setTab(t)}}>{t}</button>)}</nav>}
      <div className="db-tab-content">
      {tab==="常规" && <>
      <label>连接名称<input value={form.name} placeholder="可选" onChange={e=>change({name:e.target.value})}/></label>
      {local ? <div className="db-pair"><label>数据库文件<input required value={form.path} onChange={e=>change({path:e.target.value})}/></label>
        <button type="button" className="pill" onClick={()=>void browse()}><FolderOpen size={15}/>浏览</button></div> : <>
        <div className="db-pair"><label>主机<input required placeholder="db.example.com" value={form.host} onChange={e=>change({host:e.target.value.trim()})}/></label>
        <label>端口<input required type="number" min={1} max={65535} value={form.port||""} onChange={e=>change({port:Number(e.target.value)})}/></label></div>
        <label>用户名<input autoComplete="username" value={form.user} onChange={e=>change({user:e.target.value})}/></label>
        <div className="db-password">
          <label>密码<input type={visible?"text":"password"} autoComplete="off" spellCheck={false} placeholder="仅当前会话" value={form.password} onChange={e=>change({password:e.target.value})}/></label>
          <button type="button" className="icon db-toggle" aria-label={visible?"隐藏密码":"显示密码"} title={visible?"隐藏密码":"显示密码"} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={16}/>:<Eye size={16}/>}</button>
          <button type="button" className="icon" title="复制密码" aria-label="复制密码" disabled={!form.password} onClick={()=>void copyPassword()}><Copy size={16}/></button>
          <span role="status">{copyStatus}</span>
        </div>
        <label className="db-tls"><input type="checkbox" checked={rememberPassword} onChange={e=>setRememberPassword(e.target.checked)}/>记住密码（系统钥匙串）</label>
        <label className="db-tls"><input type="checkbox" checked={!form.disableTls} onChange={e=>change({disableTls:!e.target.checked})}/><ShieldCheck size={14}/>使用 TLS</label>
        {engine==="Oracle" && <span>需要 Oracle Instant Client</span>}
        {engine==="TiDB" && <span>建议使用只读账号</span>}
      </>}
      </>}
      {tab==="高级" && <label>请求超时（秒）<input type="number" min={1} max={120} value={form.timeout||""} onChange={e=>change({timeout:Number(e.target.value)})}/></label>}
      {tab==="数据库" && <><label>{engine==="Oracle"?"服务名":engine==="Redis"?"数据库编号":requiredDb?"初始数据库":"默认数据库（可选）"}<input value={form.database} onChange={e=>change({database:e.target.value})}/></label>{engine==="MongoDB" && <label>认证数据库（authSource）<input value={form.authSource} placeholder="留空使用默认" onChange={e=>change({authSource:e.target.value})}/></label>}</>}
      {tab==="SSH" && <label>已连接的 SSH 资产<select value={form.sshHost} onChange={e=>change({sshHost:e.target.value,proxyHost:""})}>
        <option value="">不使用隧道</option>
        {form.sshHost && !sessions.some(s=>s.id===form.sshHost) && <option value={form.sshHost}>资产未连接</option>}
        {sessions.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
      </select></label>}
      {tab==="HTTP" && <><div className="db-pair"><label>HTTP 代理主机<input value={form.proxyHost} placeholder="留空直连" onChange={e=>change({proxyHost:e.target.value,sshHost:""})}/></label><label>代理端口<input type="number" min={1} max={65535} value={form.proxyPort||""} onChange={e=>change({proxyPort:Number(e.target.value)})}/></label></div><div className="db-pair"><label>代理用户名（可选）<input autoComplete="username" value={form.proxyUser} onChange={e=>change({proxyUser:e.target.value})}/></label><label>代理密码（本次会话）<input type="password" autoComplete="off" value={form.proxyPassword} onChange={e=>change({proxyPassword:e.target.value})}/></label></div></>}      {tab==="SSL" && <>
        <label className="db-tls"><input type="checkbox" checked={!form.disableTls}
          onChange={e=>change({disableTls:!e.target.checked})}/><ShieldCheck size={14}/>使用 TLS 并验证服务器证书</label>
      </>}
      </div>
      {!local && form.disableTls && <output role="alert">TLS 已关闭，请仅在可信网络中使用。</output>}
      {message && <output role={failed?"alert":"status"}>{message}</output>}
      <footer><button className="pill" value="test"><Plug size={14}/>{busy && testing?"测试中…":"测试连接"}</button>
        {cancel && <button type="button" className="pill" onClick={cancel}>取消</button>}
        <button className="pill" value="saveOnly">仅保存</button>
        <button className="pill primary" value="connect">{busy && !testing?"连接中…":"保存并连接"}</button></footer>
    </fieldset>
  </form>;
}
