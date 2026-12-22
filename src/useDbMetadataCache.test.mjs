import test from "node:test";
import assert from "node:assert/strict";
import { buildMetaCacheKey, clearAllMetadataCaches, clearProfileCaches, createMetadataCache } from "./useDbMetadataCache.ts";

test("createMetadataCache returns hit before TTL and expires after TTL", () => {
  let clock = 1000;
  const cache = createMetadataCache(5000, () => clock);
  cache.set("db:users", { cols: 4 });
  assert.deepEqual(cache.get("db:users"), { cols: 4 });
  clock = 5999;
  assert.deepEqual(cache.get("db:users"), { cols: 4 });
  clock = 6000;
  assert.equal(cache.get("db:users"), undefined);
  assert.equal(cache.size(), 0);
});

test("createMetadataCache supports invalidate and clear", () => {
  const cache = createMetadataCache(10_000);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.invalidate("a");
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), 2);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test("buildMetaCacheKey produces deterministic pipe-delimited keys", () => {
  assert.equal(buildMetaCacheKey("p1", "app", "public", "users"), "p1|app|public|users");
  assert.equal(buildMetaCacheKey("p1"), "p1|||");
});

test("clearProfileCaches invalidates only matching profile keys across registered caches", () => {
  clearAllMetadataCaches();
  const c1 = createMetadataCache(10_000);
  const c2 = createMetadataCache(10_000);
  c1.set(buildMetaCacheKey("p1", "db", "public", "users"), 1);
  c1.set(buildMetaCacheKey("p2", "db", "public", "users"), 2);
  c2.set(buildMetaCacheKey("p1", "db", "public", "er"), 3);
  assert.equal(clearProfileCaches("p1"), 2);
  assert.equal(c1.get(buildMetaCacheKey("p1", "db", "public", "users")), undefined);
  assert.equal(c1.get(buildMetaCacheKey("p2", "db", "public", "users")), 2);
  assert.equal(c2.get(buildMetaCacheKey("p1", "db", "public", "er")), undefined);
  clearAllMetadataCaches();
});
