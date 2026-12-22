import assert from "node:assert/strict";
import test from "node:test";
import { createQuickJumpItem, filterQuickJumpIndex } from "./dbQuickJumpIndex.ts";

test("filters by db/table slash tokens and ranks exact/prefix matches first", () => {
  const items = [
    createQuickJumpItem("1", "app_users_log", "prod / core", "table", 1),
    createQuickJumpItem("2", "users", "staging / core", "table", 2),
    createQuickJumpItem("3", "users_archive", "prod / core", "table", 3),
    createQuickJumpItem("4", "users", "prod / core", "table", 4),
    createQuickJumpItem("5", "session:123", "prod / redis", "key", 5),
  ];

  assert.deepEqual(
    filterQuickJumpIndex(items, "prod/users").map((x) => x.key),
    ["4", "3", "1"],
  );
  assert.deepEqual(
    filterQuickJumpIndex(items, "users").map((x) => x.key),
    ["2", "4", "3", "1"],
  );
  assert.deepEqual(
    filterQuickJumpIndex(items, "session:").map((x) => x.kindLabel),
    ["Key"],
  );
});
