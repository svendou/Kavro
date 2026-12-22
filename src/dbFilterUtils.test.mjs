import test from "node:test";
import assert from "node:assert/strict";
import { buildRuleClause, buildWhereFromRules } from "./dbFilterUtils.ts";

const q = (c) => "`" + c + "`";

test("buildRuleClause handles null/empty/escape operators", () => {
  assert.equal(
    buildRuleClause({ id: "1", enabled: true, logic: "AND", field: "name", operator: "empty", value: "" }, q),
    "(`name` IS NULL OR `name` = '')",
  );
  assert.equal(
    buildRuleClause({ id: "2", enabled: true, logic: "AND", field: "title", operator: "contains", value: "it's" }, q),
    "`title` LIKE '%it''s%'",
  );
  assert.throws(() =>
    buildRuleClause({ id: "3", enabled: true, logic: "AND", field: "", operator: "equals", value: "x" }, q),
  );
});

test("buildWhereFromRules skips disabled rules and joins with logic", () => {
  const out = buildWhereFromRules(
    [
      { id: "1", enabled: false, logic: "AND", field: "a", operator: "equals", value: "1" },
      { id: "2", enabled: true, logic: "OR", field: "b", operator: "is_null", value: "" },
      { id: "3", enabled: true, logic: "AND", field: "c", operator: "greater", value: "5" },
    ],
    q,
  );
  assert.deepEqual(out, { condition: "`b` IS NULL AND `c` > '5'", count: 2 });
});
