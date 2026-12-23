import test from "node:test";
import assert from "node:assert/strict";
import { dockTransitionKind, computeDockAnimHeight } from "./dockTransition.ts";

test("dockTransitionKind slides on collapsed <-> split and refits on reduced motion or full exit", () => {
  assert.equal(dockTransitionKind("collapsed", "split"), "slide");
  assert.equal(dockTransitionKind("split", "collapsed"), "slide");
  assert.equal(dockTransitionKind("collapsed", "split", { reducedMotion: true }), "refit");
  assert.equal(dockTransitionKind("collapsed", "split", { resizerActive: true }), "none");
  assert.equal(dockTransitionKind("full", "split"), "refit");
  assert.equal(dockTransitionKind("full", "collapsed"), "refit");
  assert.equal(dockTransitionKind("split", "full"), "none");
  assert.equal(dockTransitionKind("split", "split"), "none");
});

test("computeDockAnimHeight clamps target height to 61% of workbench height", () => {
  assert.equal(computeDockAnimHeight(320, 800), 320);
  assert.equal(computeDockAnimHeight(600, 800), 488);
  assert.equal(computeDockAnimHeight(240, 0), 0);
});
