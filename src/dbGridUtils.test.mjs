import test from "node:test";
import assert from "node:assert/strict";
import {
  estimateColumnWidth,
  isBoolType,
  isDateTimeType,
  isImagePreviewable,
  isJsonLike,
  parseEnumOptions,
  previewCellText,
  toHex,
} from "./dbGridUtils.ts";

test("estimateColumnWidth sizes id/date/long text columns within bounds", () => {
  assert.equal(estimateColumnWidth("id", ["1", "2"]), 88);
  assert.equal(estimateColumnWidth("created_at", ["2026-12-22"]), 120);
  assert.equal(estimateColumnWidth("bio", ["x".repeat(200)]), 320);
  assert.equal(estimateColumnWidth("a", [null]), 72);
});

test("parseEnumOptions handles escaped quotes and ignores non-enum types", () => {
  assert.deepEqual(parseEnumOptions("ENUM('open','it''s','a\\'b')"), ["open", "it's", "a'b"]);
  assert.deepEqual(parseEnumOptions("VARCHAR(255)"), []);
  assert.deepEqual(parseEnumOptions(undefined), []);
});

test("isDateTimeType, isBoolType, isImagePreviewable, isJsonLike, and toHex behave cleanly", () => {
  assert.equal(isDateTimeType("DATETIME(3)"), true);
  assert.equal(isDateTimeType("VARCHAR(20)"), false);
  assert.equal(isBoolType("tinyint(1) unsigned"), true);
  assert.equal(isBoolType("int"), false);
  assert.equal(isImagePreviewable("https://example.com/a.png?v=1"), true);
  assert.equal(isImagePreviewable("data:image/png;base64,abc"), true);
  assert.equal(isImagePreviewable("hello world"), false);
  assert.equal(isJsonLike("jsonb", "x"), true);
  assert.equal(isJsonLike(undefined, '{"a":1}'), true);
  assert.equal(isJsonLike(undefined, "{bad"), false);
  assert.ok(toHex("Hi").startsWith("000000  48 69"));
});

test("previewCellText truncates oversized values with ellipsis", () => {
  assert.equal(previewCellText("short", 10), "short");
  assert.equal(previewCellText("abcdefghijkl", 5), "abcde…");
});
