import { useState } from "react";
import { Database, FolderOpen, Plug, ShieldCheck } from "lucide-react";
import { request } from "./data";

export const initial = {engine:"MySQL", host:"", port:3306, database:"", user:"", name:"", path:""};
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
  const [form,setForm]=useState({...profile,password:""});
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
    setMessage("");
    setForm({...form,...values});
  }
  async function submit(test:boolean){
    setTesting(test);
    setMessage("");
    try {
      await connect(form,test?"test":"save");
      if(test){setFailed(false);setMessage("连接成功");}
    } catch(e){setFailed(true);setMessage(String(e));}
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
        <label>密码<input type="password" autoComplete="off" placeholder="仅当前会话" value={form.password} onChange={e=>change({password:e.target.value})}/></label>
        <span><ShieldCheck size={14}/> TLS · 验证服务器证书</span>
      </>}
      {message && <output role={failed?"alert":"status"}>{message}</output>}
      <footer><button className="pill" value="test"><Plug size={14}/>{busy && testing?"测试中…":"测试连接"}</button>
        {cancel && <button type="button" className="pill" onClick={cancel}>取消</button>}
        <button className="pill primary">{busy && !testing?"连接中…":"保存并连接"}</button></footer>
    </fieldset>
  </form>;
}
