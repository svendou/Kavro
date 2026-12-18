import test from "node:test";
import assert from "node:assert/strict";
import {ports,cleanProfiles,driver,recoverProfiles,portableProfiles,restoreProfiles} from "./dbProfiles.ts";
test("bad entries do not erase valid profiles",()=>{
 const backups=[];
 Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{setItem:(k,v)=>backups.push(JSON.parse(v))}});
 const good={engine:"TiDB",host:"localhost",port:4000};
 assert.equal(recoverProfiles([null,good,{password:"secret",session:"abc"}]).length,1);
 assert.deepEqual(backups,[2]);
 delete globalThis.localStorage;
});

test("database sync strips credentials and sessions while retaining routes",()=>{
 const profile={engine:"TiDB",host:"localhost",port:4000,user:"reader",password:"secret",sshHost:"asset",session:"temp",privateKey:"secret",path:"secret",timeout:32};
 const [safe]=cleanProfiles([profile]);
 assert.equal(safe.sshHost,"asset");
 assert.equal(safe.port,4000);
 assert.equal(safe.timeout,32);
 assert.equal(safe.path,"");
 for(const key of ["password","session","privateKey"])assert.ok(!(key in safe));
 assert.deepEqual(cleanProfiles([safe]),[safe]);
 assert.throws(()=>cleanProfiles([{...profile,host:"reader:secret@host"}]));
});
test("engine defaults and compatibility presets",()=>{
 assert.deepEqual([ports.TiDB,ports.Redis,ports.Oracle,ports.MongoDB,ports.PostgreSQL],[4000,6379,1521,27017,5432]);
 assert.equal(driver("Valkey"),"Redis");
 assert.equal(driver("Aurora PostgreSQL"),"PostgreSQL");
});
test("profiles get stable IDs and preserve them through sync",()=>{
 const [first]=cleanProfiles([{engine:"MySQL",host:"localhost",port:3306,user:"reader"}]);
 const [second]=cleanProfiles([first]);
 assert.match(first.id,/^db-/);
 assert.equal(second.id,first.id);
});test("proxy host accepts bracketed IPv6",()=>{ const [safe]=cleanProfiles([{engine:"MySQL",host:"localhost",port:3306,proxyHost:"[2001:db8::1]",proxyPort:8080}]); assert.equal(safe.proxyHost,"[2001:db8::1]"); });
test("sync never forwards local secrets or reuses credentials for a changed endpoint",()=>{
 const local=[{id:"fixture",engine:"MySQL",host:"localhost",user:"abc",port:3306,cert:"private",key:"private",socket:"private",ca:"private",proxyPassword:"private",password:"private",session:"private",rememberPassword:true}];
 const synced=portableProfiles(local);
 assert.ok(!JSON.stringify(synced).includes("private"));
 assert.equal(restoreProfiles(synced,local)[0].key,"private");
 assert.equal(restoreProfiles([{...synced[0],host:"other"}],local)[0].rememberPassword,false);
});
test("TLS stays off unless explicitly enabled",()=>{
 const [plain]=cleanProfiles([{engine:"MySQL",host:"db.internal",port:3306}]);
 const [secure]=cleanProfiles([{engine:"MySQL",host:"db.internal",port:3306,disableTls:false}]);
 assert.equal(plain.disableTls,true);
 assert.equal(secure.disableTls,false);
});
