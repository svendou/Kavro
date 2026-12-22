import test from "node:test";
import assert from "node:assert/strict";
import { loadSessionTabs, saveSessionTabs, SESSION_TABS_KEY } from "./useDbSessionTabs.ts";

test("loadSessionTabs handles valid JSON, non-array, and invalid JSON", () => {
  const store = new Map([[SESSION_TABS_KEY, JSON.stringify([{ profileId: "p1", kind: "table", name: "users" }])]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(loadSessionTabs(storage).length, 1);

  store.set(SESSION_TABS_KEY, '{"bad":true}');
  assert.deepEqual(loadSessionTabs(storage), []);

  store.set(SESSION_TABS_KEY, "{broken");
  assert.deepEqual(loadSessionTabs(storage), []);
});

test("saveSessionTabs bounds snapshot length", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const many = Array.from({ length: 25 }, (_, i) => ({ profileId: "p1", kind: "table", name: "t" + i }));
  const saved = saveSessionTabs(storage, many, 20);
  assert.equal(saved.length, 20);
  assert.equal(JSON.parse(store.get(SESSION_TABS_KEY)).length, 20);
});
