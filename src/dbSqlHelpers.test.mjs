import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, sqlLit } from "./dbSqlHelpers.ts";

test("sqlLit escapes single quotes and MySQL backslashes", () => {
  assert.equal(sqlLit("it's a \\test", true), "'it''s a \\\\test'");
  assert.equal(sqlLit("it's a \\test", false), "'it''s a \\test'");
});

test("parseCsv handles quotes, escaped quotes, CRLF, and blank lines", () => {
  const csv = ' id , name , note \r\n1,"Alice, Bob","line1\nline2"\r\n\r\n2,"Eve","a ""quoted"" note"\r\n';
  assert.deepEqual(parseCsv(csv), {
    columns: ["id", "name", "note"],
    rows: [
      ["1", "Alice, Bob", "line1\nline2"],
      ["2", "Eve", 'a "quoted" note'],
    ],
  });
  assert.deepEqual(parseCsv(""), { columns: [], rows: [] });
});

import { containsDdlStatement } from "./dbSqlHelpers.ts";

test("containsDdlStatement detects DDL and ignores SELECT/INSERT/UPDATE/DELETE", () => {
  assert.equal(containsDdlStatement("/* note */ CREATE TABLE t (id INT)"), true);
  assert.equal(containsDdlStatement("-- c\nALTER TABLE t ADD COLUMN a INT"), true);
  assert.equal(containsDdlStatement("DROP VIEW v1"), true);
  assert.equal(containsDdlStatement("TRUNCATE TABLE t"), true);
  assert.equal(containsDdlStatement("SELECT 'CREATE TABLE x' FROM t"), false);
  assert.equal(containsDdlStatement("UPDATE t SET name = 'ALTER TABLE' WHERE id = 1"), false);
  assert.equal(containsDdlStatement("INSERT INTO t VALUES (1)"), false);
  assert.equal(containsDdlStatement("DELETE FROM t WHERE id = 1"), false);
});
