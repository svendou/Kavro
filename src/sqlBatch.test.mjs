import { test } from "node:test";
import assert from "node:assert/strict";
import { statements, sqlAction } from "./sqlBatch.ts";

test("split batches without splitting strings and comments",()=>{
  assert.equal(statements("SELECT 'a;b'; --c;\nSELECT 1").length,2);
  assert.equal(statements("SELECT $$;$$; SELECT 2;").length,2);
  assert.throws(()=>statements("select 1;/*comment*/USE b; DELETE FROM t"));
  assert.throws(()=>statements("SET search_path=public;SELECT 1"));
});
test("danger checks only consider outer predicates",()=>{
  assert.equal(sqlAction("UPDATE t SET v='WHERE'").danger,true);
  assert.equal(sqlAction("UPDATE t SET v=(SELECT 1 WHERE true)").danger,true);
  assert.equal(sqlAction("DELETE FROM t WHERE id=1").danger,false);
  assert.equal(sqlAction("WITH x AS (SELECT 1) UPDATE t SET c=2").write,true);
  assert.equal(sqlAction("SELECT 'drop'").danger,false);
});
