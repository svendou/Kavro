import test from "node:test";
import assert from "node:assert/strict";
import { analyzeExplainRisks } from "./dbExplainUtils.ts";

test("analyzeExplainRisks detects full scan, temp table, filesort, and high row estimate", () => {
  const risks = analyzeExplainRisks(
    "EXPLAIN SELECT * FROM orders",
    ["table", "type", "rows", "Extra"],
    [["orders", "ALL", "25000", "Using temporary; Using filesort"]],
  );
  assert.equal(risks.length, 4);
  assert.equal(risks[0].level, "high");
  assert.deepEqual(analyzeExplainRisks("SELECT 1", ["a"], [["1"]]), []);
});
