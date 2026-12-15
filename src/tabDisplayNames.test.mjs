import test from "node:test";
import assert from "node:assert/strict";
import { tabDisplayNames } from "./tabDisplayNames.ts";

test("number only ordinary tabs on the same host in visual order", () => {
  const tab = { host: { id: "A" }, name: "alpha" };
  const first = { ...tab, id: "1" };
  const second = { ...tab, id: "2" };
  const others = [{ ...tab, id: "3", customName: true }, { ...tab, id: "4", container: {} },
    { ...tab, id: "5", host: { id: "B" } }, { id: "6" }];
  assert.deepEqual([...tabDisplayNames([second, ...others, first])], [["2", "alpha #1"], ["1", "alpha #2"]]);
  assert.equal(tabDisplayNames([first, ...others]).size, 0);
});
