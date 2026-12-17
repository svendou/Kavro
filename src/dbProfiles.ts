export const savedKey = "kavro-db-profiles";
export type SshSessionOption={id:string;name:string;session:string};
export function recoverProfiles(value:unknown){
  let rejected=0;
  const valid=(Array.isArray(value)?value:[value]).flatMap(item=>{
    try{return cleanProfiles([item]);}catch{rejected++;return [];}
  });
  if(rejected) localStorage.setItem("kavro-local-invalid-db-count",String(rejected));
  return valid;
}
export const ports:Record<string,number> = {
  MySQL:3306, TiDB:4000, PostgreSQL:5432, MariaDB:3306, SQLite:0,
  MongoDB:27017, Redis:6379, Oracle:1521, "SQL Server":1433, ClickHouse:8123,
  Elasticsearch:9200, OpenSearch:9200, Valkey:6379, KeyDB:6379,
  "OceanBase (MySQL)":2881, "Aurora MySQL":3306, "Aurora PostgreSQL":5432,
  "PolarDB MySQL":3306, CockroachDB:26257, "YugabyteDB YSQL":5433,
};
export function driver(engine:string) {
  if(["OceanBase (MySQL)","Aurora MySQL","PolarDB MySQL"].includes(engine))return "MySQL";
  if(["Aurora PostgreSQL","CockroachDB","YugabyteDB YSQL"].includes(engine))return "PostgreSQL";
  if(["Valkey","KeyDB"].includes(engine))return "Redis";
  return engine;
}
export function cleanProfiles(value:unknown){
  if(!Array.isArray(value)) throw Error("数据库连接格式错误");
  return value.map(p=>{
    if(!p || !Object.hasOwn(ports,p.engine) || !Number.isInteger(p.port) || p.port<0 || p.port>65535)
      throw Error("不支持的数据库连接");
    const text=(key:string)=>typeof p[key]==="string"?p[key]:"";
    const host=text("host");
    if(/[\s/@?#]/.test(host))throw Error("主机仅支持域名或 IP");
    return {engine:text("engine"),name:text("name"),host,port:Number(p.port),database:text("database"),
      user:text("user"),path:p.engine==="SQLite"?text("path"):"",disableTls:p.disableTls===true,
      timeout:Number.isInteger(p.timeout)?p.timeout:20,sshHost:text("sshHost"),
      proxyHost:/^[a-zA-Z0-9.:-]+$/.test(text("proxyHost"))?text("proxyHost"):"",
      proxyPort:Number.isInteger(p.proxyPort)?p.proxyPort:8080};
  });
}
