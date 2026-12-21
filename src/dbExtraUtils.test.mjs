import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRedisKeyTree,
  computeNumericStats,
  extractSqlParams,
  formatHexBytes,
  formatUnixTimestamp,
  generateDataDictionary,
  generateMockValue,
  parseNavicatNcx,
  resultMarkdown,
  resultTsv,
  singleTableFromSelect,
  substituteSqlParams,
  transformSqlCase,
  tryDecodeBase64Text,
  tryDecodeMsgPack,
  tryDecodeUrlText,
  tryDecompressBytes,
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

test("buildRedisKeyTree groups colon-delimited keys into nested namespace folders with counts", () => {
  const tree = buildRedisKeyTree([
    "spider-swarm:shulex:production:a",
    "spider-swarm:shulex:production:b",
    "spider-swarm:shulex:web-session:s1",
    "pluse-hub:ehunt:1",
    "plain_key",
  ]);
  assert.equal(tree.totalCount, 5);
  assert.equal(tree.keys.length, 1);
  assert.equal(tree.keys[0].name, "plain_key");
  assert.equal(tree.folders.length, 2);
  const swarm = tree.folders.find((f) => f.segment === "spider-swarm");
  assert.equal(swarm?.totalCount, 3);
  assert.equal(swarm?.folders[0].segment, "shulex");
  assert.equal(swarm?.folders[0].folders.length, 2);
  assert.equal(swarm?.folders[0].folders[0].segment, "production");
  assert.equal(swarm?.folders[0].folders[0].totalCount, 2);
});

test("resultMarkdown, singleTableFromSelect, formatHexBytes and generateMockValue work as expected", () => {
  const md = resultMarkdown({ columns: ["id", "name"], rows: [["1", "a|b"], ["2", null]] });
  assert.match(md, /\| 1 \| a\\\|b \|/);
  assert.match(md, /\| 2 \| NULL \|/);
  assert.equal(singleTableFromSelect("SELECT * FROM `users` WHERE id > 1"), "users");
  assert.equal(singleTableFromSelect("SELECT * FROM users JOIN orders ON users.id = orders.uid"), null);
  assert.match(formatHexBytes(new Uint8Array([0x1f, 0x8b, 0x41])), /1f 8b 41/);
  assert.equal(generateMockValue("email", "varchar(100)", 0), "user1@example.com");
  assert.equal(generateMockValue("price", "decimal(10,2)", 1), "25.00");
  // MsgPack: {"a": 1} => 0x81, 0xa1, 'a'(0x61), 0x01
  assert.deepEqual(tryDecodeMsgPack(new Uint8Array([0x81, 0xa1, 0x61, 0x01])), { a: 1 });
  assert.ok(formatUnixTimestamp("1700000000")?.startsWith("2023-11-"));
  assert.equal(tryDecodeBase64Text("aGVsbG8="), "hello");
  assert.equal(tryDecodeUrlText("a%20b%E4%B8%AD"), "a b中");
  assert.equal(resultTsv({ columns: ["a", "b"], rows: [["1", "2\t3"]] }), "a\tb\n1\t2 3");
});

test("tryDecompressBytes decompresses large (>200KB) gzip JSON payload without stream deadlock", async () => {
  const bigJson = JSON.stringify({ items: Array.from({ length: 4000 }, (_, i) => ({ id: i, text: "hello world " + i })) });
  const compressed = new Uint8Array(
    await new Response(new Blob([bigJson]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer(),
  );
  const res = await tryDecompressBytes(compressed);
  assert.equal(res?.codec, "gzip");
  assert.equal(res?.text, bigJson);
});
