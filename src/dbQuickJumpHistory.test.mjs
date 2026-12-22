import assert from "node:assert/strict";
import test from "node:test";
import { clearQuickJumpHistory, loadQuickJumpHistory, recordQuickJumpHit, sortQuickJumpItems } from "./dbQuickJumpHistory.ts";

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

test("records hits and pins most recent items first", () => {
  const storage = makeStorage();
  recordQuickJumpHit(storage, "users", 1000);
  recordQuickJumpHit(storage, "orders", 2000);
  recordQuickJumpHit(storage, "users", 3000);
  const history = loadQuickJumpHistory(storage);
  assert.equal(history.users.count, 2);
  const sorted = sortQuickJumpItems(
    [{ key: "alpha" }, { key: "orders" }, { key: "users" }, { key: "zeta" }],
    history,
  );
  assert.deepEqual(
    sorted.map((x) => x.key),
    ["users", "orders", "alpha", "zeta"],
  );
});

test("clearQuickJumpHistory empties stored entries", () => {
  const storage = makeStorage();
  recordQuickJumpHit(storage, "users", 1000);
  clearQuickJumpHistory(storage);
  assert.deepEqual(loadQuickJumpHistory(storage), {});
});
