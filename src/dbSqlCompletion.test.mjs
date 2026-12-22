import test from "node:test";
import assert from "node:assert/strict";
import { buildSqlCompletions, detectSqlClause, extractSqlAliases } from "./dbSqlCompletion.ts";

const schema = {
  users: ["id", "email", "created_at"],
  orders: ["id", "user_id", "amount"],
};

test("statement start ranks SELECT first for 'se' prefix", () => {
  const res = buildSqlCompletions("se", 2, schema, false);
  assert.ok(res);
  const matching = res.options
    .filter((o) => o.label.toLowerCase().startsWith("se"))
    .sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
  assert.equal(matching[0].label, "SELECT");
  assert.equal(matching[1].label, "SELECT * FROM ");
});

test("FROM clause prioritizes schema tables over keywords", () => {
  const sql = "SELECT * FROM u";
  const res = buildSqlCompletions(sql, sql.length, schema, false);
  assert.ok(res);
  const usersOpt = res.options.find((o) => o.label === "users");
  const updateOpt = res.options.find((o) => o.label === "UPDATE");
  assert.ok(usersOpt && updateOpt);
  assert.ok((usersOpt.boost ?? 0) > (updateOpt.boost ?? 0));
});

test("alias dot completion returns columns of aliased table", () => {
  const sql = "SELECT u. FROM users u";
  const pos = sql.indexOf("u.") + 2;
  const res = buildSqlCompletions(sql, pos, schema, false);
  assert.ok(res);
  assert.deepEqual(
    res.options.map((o) => o.label),
    ["id", "email", "created_at"],
  );
  assert.equal(res.options[0].detail, "users");
});

test("WHERE clause prioritizes columns of referenced table", () => {
  const sql = "SELECT * FROM orders WHERE a";
  assert.equal(detectSqlClause(sql), "column");
  const res = buildSqlCompletions(sql, sql.length, schema, false);
  assert.ok(res);
  const amountOpt = res.options.find((o) => o.label === "amount");
  const andOpt = res.options.find((o) => o.label === "AND");
  assert.ok(amountOpt && andOpt);
  assert.ok((amountOpt.boost ?? 0) > (andOpt.boost ?? 0));
  assert.deepEqual(extractSqlAliases("SELECT * FROM orders o JOIN users u ON o.user_id = u.id").aliases, {
    o: "orders",
    u: "users",
  });
});

test("suppresses completion inside string literals and SQL comments", () => {
  assert.equal(buildSqlCompletions("SELECT * FROM users WHERE name = 'se", 36, schema, false), null);
  assert.equal(buildSqlCompletions("-- select from us", 17, schema, false), null);
  assert.equal(buildSqlCompletions("/* select us", 12, schema, false), null);
  const afterComment = "/* note */ SELECT * FROM users u WHERE u.";
  const res = buildSqlCompletions(afterComment, afterComment.length, schema, false);
  assert.ok(res && res.options.some((o) => o.label === "email"));
});

test("extractSqlAliases handles schema-qualified table names", () => {
  const sql = "SELECT u. FROM public.users u";
  const pos = sql.indexOf("u.") + 2;
  const res = buildSqlCompletions(sql, pos, schema, false);
  assert.ok(res);
  assert.deepEqual(
    res.options.map((o) => o.label),
    ["id", "email", "created_at"],
  );
});
