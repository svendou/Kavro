import test from "node:test";
import assert from "node:assert/strict";
import { tokenizeInlineMarkdown } from "./inlineMarkdown.ts";

test("tokenizeInlineMarkdown parses bold, inline code, and preserves plain text", () => {
  const tokens = tokenizeInlineMarkdown("修复 **Redis** 的 `url` 解析");
  assert.deepEqual(tokens, [
    { kind: "text", value: "修复 " },
    { kind: "bold", value: "Redis" },
    { kind: "text", value: " 的 " },
    { kind: "code", value: "url" },
    { kind: "text", value: " 解析" },
  ]);
});

test("tokenizeInlineMarkdown keeps unclosed delimiters and empty pairs as plain text", () => {
  assert.deepEqual(tokenizeInlineMarkdown("未闭合 **bold 与 `code"), [
    { kind: "text", value: "未闭合 **bold 与 `code" },
  ]);
  assert.deepEqual(tokenizeInlineMarkdown("**** ``"), [
    { kind: "text", value: "**** ``" },
  ]);
});
