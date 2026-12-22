import test from "node:test";
import assert from "node:assert/strict";
import { computeVirtualWindow } from "./dbVirtualWindow.ts";

test("computeVirtualWindow clamps empty lists and computes overscan window", () => {
  assert.deepEqual(computeVirtualWindow(0, 100, 400, 28), {
    start: 0,
    end: 0,
    offsetTop: 0,
    totalHeight: 0,
  });

  const w = computeVirtualWindow(1000, 280, 280, 28, 4);
  assert.equal(w.start, 6);
  assert.equal(w.end, 24);
  assert.equal(w.offsetTop, 6 * 28);
  assert.equal(w.totalHeight, 28000);
});

test("computeVirtualWindow clamps start/end near top and bottom", () => {
  const top = computeVirtualWindow(100, -50, 280, 28, 5);
  assert.equal(top.start, 0);
  const bottom = computeVirtualWindow(20, 1000, 280, 28, 5);
  assert.equal(bottom.end, 20);
});

test("computeVirtualWindow tracks 1200 rows at comfortable 35px density accurately", () => {
  const win = computeVirtualWindow(1200, 17500, 700, 35, 12);
  assert.equal(win.totalHeight, 1200 * 35);
  assert.equal(win.start, 488);
  assert.equal(win.end, 532);
  assert.equal(win.offsetTop, 488 * 35);
});
