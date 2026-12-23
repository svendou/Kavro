import { test } from "node:test";
test("MySQL hash comments preserve the transaction",()=>{
 const items=statements("INSERT INTO t VALUES('#abc');UPDATE t SET id=1;# done;","MySQL");
 assert.equal(items.length,2);
 assert.ok(atomic(items));
});
test("a trailing comment does not disable transactions",()=>{
 assert.ok(atomic(statements("INSERT INTO t VALUES(1); DELETE FROM t WHERE id=1; -- done")));
});
import assert from "node:assert/strict";
import { atomic, statements, sqlAction } from "./sqlBatch.ts";
test("comments and identifiers preserve batch transactions", () => {
  assert.ok(atomic(["-- before\nUPDATE t SET returning=2", "/* note */ DELETE FROM t WHERE id=1"]));
  assert.ok(!atomic(["SELECT 1", "DELETE FROM t"]));
});
test("escaped quotes and function bodies stay intact", () => {
  assert.equal(statements("INSERT INTO t VALUES ('it\\'s;ok'); SELECT 2", "MySQL").length, 2);
  assert.equal(
    statements(
      "CREATE FUNCTION f() RETURNS void AS $f$ BEGIN PERFORM 1; END; $f$ LANGUAGE plpgsql; SELECT 2",
      "PostgreSQL",
    ).length,
    2,
  );
});

test("split batches without splitting strings and comments", () => {
  assert.equal(statements("SELECT 'a;b'; --c;\nSELECT 1").length, 2);
  assert.equal(statements("SELECT $$;$$; SELECT 2;").length, 2);
  assert.throws(() => statements("select 1;/*comment*/USE b; DELETE FROM t"));
  assert.throws(() => statements("SET search_path=public;SELECT 1"));
});
test("danger checks only consider outer predicates", () => {
  assert.equal(sqlAction("UPDATE t SET v='WHERE'").danger, true);
  assert.equal(sqlAction("UPDATE t SET v=(SELECT 1 WHERE true)").danger, true);
  assert.equal(sqlAction("DELETE FROM t WHERE id=1").danger, false);
  assert.equal(sqlAction("WITH x AS (SELECT 1) UPDATE t SET c=2").write, true);
  assert.equal(sqlAction("SELECT 'drop'").danger, false);
});

test("manual transaction commands require a persistent session", () => {
  for (const sql of ["/* note */ BEGIN", "START TRANSACTION", "COMMIT", "ROLLBACK TO x", "SAVEPOINT x", "SET autocommit=0"])
    assert.throws(() => statements(sql), /不支持跨语句/, sql);
  for (const sql of ["SELECT 'commit'", "UPDATE t SET a=1", "INSERT INTO t VALUES ('BEGIN')"])
    assert.deepEqual(statements(sql), [sql]);
});
