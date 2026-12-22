import test from "node:test";
import assert from "node:assert/strict";
import { MAX_DDL_HIGHLIGHT_LENGTH, tokenizeDdl } from "./ddlHighlight.ts";

test("tokenizeDdl handles block comments, line comments, escaped backticks, and double-quoted idents", () => {
  const ddl = `/* header comment */
CREATE TABLE \`a\`\`b\` (
  "user_id" BIGINT NOT NULL DEFAULT 0 COMMENT 'it''s ok' -- tail
);`;
  const tokens = tokenizeDdl(ddl);
  assert.ok(tokens.some((t) => t.kind === "comment" && t.value === "/* header comment */"));
  assert.ok(tokens.some((t) => t.kind === "comment" && t.value === "-- tail"));
  assert.ok(tokens.some((t) => t.kind === "ident" && t.value === "`a``b`"));
  assert.ok(tokens.some((t) => t.kind === "ident" && t.value === '"user_id"'));
  assert.ok(tokens.some((t) => t.kind === "str" && t.value === "'it''s ok'"));
  assert.ok(tokens.some((t) => t.kind === "kw" && t.value === "CREATE"));
  assert.ok(tokens.some((t) => t.kind === "kw" && t.value === "BIGINT"));
});

test("tokenizeDdl skips tokenization for oversized DDL strings", () => {
  const huge = "CREATE TABLE t (id INT); ".repeat(Math.ceil(MAX_DDL_HIGHLIGHT_LENGTH / 20));
  assert.deepEqual(tokenizeDdl(huge), [{ kind: "plain", value: huge }]);
});
