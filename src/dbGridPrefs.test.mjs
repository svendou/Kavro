import assert from "node:assert/strict";
import test from "node:test";
import { buildGridPrefKey, loadGridViewPref, removeGridViewPref, saveGridViewPref } from "./dbGridPrefs.ts";

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

test("saves and loads grid view pref keyed by column name", () => {
  const storage = makeStorage();
  const key = buildGridPrefKey("p1", "app", "public", "users");
  saveGridViewPref(
    storage,
    key,
    { frozenCount: 2, hiddenColNames: ["secret"], colWidths: { id: 90, email: 240 } },
    80,
    1000,
  );
  const loaded = loadGridViewPref(storage, key);
  assert.deepEqual(loaded, {
    frozenCount: 2,
    hiddenColNames: ["secret"],
    colWidths: { id: 90, email: 240 },
    updatedAt: 1000,
  });
});

test("evicts least recently updated entries when exceeding maxEntries", () => {
  const storage = makeStorage();
  saveGridViewPref(storage, "a", { frozenCount: 1 }, 2, 100);
  saveGridViewPref(storage, "b", { frozenCount: 2 }, 2, 200);
  saveGridViewPref(storage, "c", { frozenCount: 3 }, 2, 300);
  assert.equal(loadGridViewPref(storage, "a"), undefined);
  assert.equal(loadGridViewPref(storage, "b")?.frozenCount, 2);
  assert.equal(loadGridViewPref(storage, "c")?.frozenCount, 3);
});

test("removeGridViewPref deletes only the specified table key", () => {
  const storage = makeStorage();
  saveGridViewPref(storage, "k1", { frozenCount: 1 }, 80, 100);
  saveGridViewPref(storage, "k2", { frozenCount: 2 }, 80, 200);
  removeGridViewPref(storage, "k1");
  assert.equal(loadGridViewPref(storage, "k1"), undefined);
  assert.equal(loadGridViewPref(storage, "k2")?.frozenCount, 2);
});

test("migrates legacy pipe-delimited grid pref key to JSON key", () => {
  const storage = makeStorage();
  const legacy = "p1|app|public|orders";
  storage.setItem(
    "kavro.db.gridPrefs.v1",
    JSON.stringify({ [legacy]: { frozenCount: 1, hiddenCols: [2], updatedAt: 500 } }),
  );
  const newKey = buildGridPrefKey("p1", "app", "public", "orders");
  const loaded = loadGridViewPref(storage, newKey);
  assert.equal(loaded?.frozenCount, 1);
  assert.deepEqual(loaded?.hiddenCols, [2]);
  const rawStore = JSON.parse(storage.getItem("kavro.db.gridPrefs.v1"));
  assert.equal(rawStore[legacy], undefined);
  assert.ok(rawStore[newKey]);
});
