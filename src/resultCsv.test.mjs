import test from "node:test";
import assert from "node:assert/strict";
import { resultCsv } from "./resultCsv.ts";

test("CSV quotes headers, newlines, commas and double quotes", () => {
  assert.equal(resultCsv({columns: ["a,b", "c"], rows: [['"a"', null], ["x\ry", "a\nb"]]}),
    '"a,b",c\r\n"""a""",\r\n"x\ry","a\nb"');
});
