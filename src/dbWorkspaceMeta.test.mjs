import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRoutinesSql,
  buildTableMetaSql,
  parseRoutineRows,
  parseTableMetaRows,
} from "./dbWorkspaceMeta.ts";

test("buildTableMetaSql escapes quotes for PostgreSQL and MySQL", () => {
  assert.match(buildTableMetaSql("PostgreSQL", "db", "o'reilly"), /n.nspname = 'o''reilly'/);
  assert.match(buildTableMetaSql("MySQL", "app'db"), /TABLE_SCHEMA = 'app''db'/);
});

test("parseTableMetaRows ignores negative row counts and empty names", () => {
  assert.deepEqual(
    parseTableMetaRows([
      ["users", "120", "用户表"],
      ["view_a", "-1", ""],
      [null, "10", "skip"],
    ]),
    {
      users: { rows: "120", comment: "用户表" },
      view_a: { rows: undefined, comment: undefined },
    },
  );
});

test("buildRoutinesSql and parseRoutineRows handle PostgreSQL and MySQL", () => {
  assert.equal(buildRoutinesSql("MySQL", ""), null);
  const pg = buildRoutinesSql("PostgreSQL", "app", "public");
  assert.ok(pg && pg.routinesSql.includes("specific_schema = 'public'"));
  assert.deepEqual(parseRoutineRows([["fn_a", ""], ["fn_b", "SELECT 1"]], "ROUTINE"), [
    { name: "fn_a", kind: "ROUTINE", body: "-- fn_a" },
    { name: "fn_b", kind: "ROUTINE", body: "SELECT 1" },
  ]);
});
