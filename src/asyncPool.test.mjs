import test from "node:test";
import assert from "node:assert/strict";
import { mapWithConcurrency } from "./asyncPool.ts";

test("mapWithConcurrency respects concurrency limit and preserves order", async () => {
  let active = 0;
  let maxActive = 0;
  const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 10));
    active -= 1;
    return n * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
  assert.ok(maxActive <= 2);
});

test("mapWithConcurrency stops scheduling new work when cancelled", async () => {
  let cancelled = false;
  let ran = 0;
  await mapWithConcurrency(
    [1, 2, 3, 4, 5, 6],
    1,
    async (n) => {
      ran += 1;
      if (n === 2) cancelled = true;
      return n;
    },
    () => cancelled,
  );
  assert.equal(ran, 2);
});
