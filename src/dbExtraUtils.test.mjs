import test from "node:test";
import assert from "node:assert/strict";
import {
  computeNumericStats,
  extractSqlParams,
  generateDataDictionary,
  parseNavicatNcx,
  substituteSqlParams,
  transformSqlCase,
} from "./dbExtraUtils.ts";

test("computeNumericStats computes sum, avg, min, max and skips non-numeric values", () => {
  const s = computeNumericStats(["10", "20", null, "", "abc", "30"]);
  assert.equal(s.count, 6);
  assert.equal(s.nonEmpty, 4);
  assert.equal(s.numCount, 3);
  assert.equal(s.sum, 60);
  assert.equal(s.avg, 20);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
});

test("extractSqlParams and substituteSqlParams handle :param and ${param} without touching strings", () => {
  const sql = "SELECT * FROM users WHERE id = :uid AND status = ${st} AND note = ':ignored'";
  assert.deepEqual(extractSqlParams(sql), ["uid", "st"]);
  assert.equal(
    substituteSqlParams(sql, { uid: "42", st: "active" }),
    "SELECT * FROM users WHERE id = 42 AND status = 'active' AND note = ':ignored'",
  );
});

test("transformSqlCase changes only SQL keywords and preserves string literals", () => {
  const out = transformSqlCase("select id, 'select from' from users where id = 1", "upper");
  assert.equal(out, "SELECT id, 'select from' FROM users WHERE id = 1");
});

test("generateDataDictionary outputs Markdown and HTML tables", () => {
  const md = generateDataDictionary(
    "shop",
    [{ name: "users", comment: "用户表", columns: [{ name: "id", type: "bigint", nullable: false, pk: true, def: "", comment: "主键" }] }],
    "md",
  );
  assert.match(md, /# shop 数据字典/);
  assert.match(md, /\| id \| `bigint` \| PRI \| NO \|/);
  const html = generateDataDictionary(
    "shop",
    [{ name: "users", columns: [{ name: "id", type: "bigint", nullable: false, pk: true, def: "", comment: "" }] }],
    "html",
  );
  assert.match(html, /<h1>shop 数据字典<\/h1>/);
});

test("parseNavicatNcx extracts connections from Navicat XML", () => {
  const xml = `<Connections><Connection ConnectionName="prod-db" ConnType="MYSQL" Host="10.0.0.1" Port="3306" UserName="root" Database="app" /><Connection ConnectionName="pg-test" ConnType="PGSQL" Host="10.0.0.2" Port="5432" UserName="postgres" /></Connections>`;
  const list = parseNavicatNcx(xml);
  assert.equal(list.length, 2);
  assert.equal(list[0].engine, "MySQL");
  assert.equal(list[0].host, "10.0.0.1");
  assert.equal(list[1].engine, "PostgreSQL");
  assert.equal(list[1].port, 5432);
});
