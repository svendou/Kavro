import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, rebuild } from "./workspaceSnapshot.ts";

test("restore split geometry and focus without storing connection details", () => {
  const host = { id: "A", name: "demo", secret: "private-value" };
  const raw = snapshot([{host, pinned:true, panes:[{id:"a",host},{id:"b",zoomSize:18}],
    focusedPaneId:"b", tree:{id:"root",direction:"row",ratio:60,first:"a",second:"b"}}]);
  assert.ok(!raw.includes("private-value"));
  let n = 0;
  const [tab] = rebuild(raw, [host], () => String(++n));
  assert.equal(tab.tree.ratio,60);
  assert.equal(tab.focusedPaneId,tab.tree.second);
  assert.equal(tab.panes[1].source,tab.tree.first);
  assert.equal(tab.panes[1].zoomSize,18);
  assert.equal(tab.pinned,true);
  assert.deepEqual(rebuild(raw,[],()=> "unused"),[]);
});
