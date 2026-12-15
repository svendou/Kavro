import test from "node:test";
import assert from "node:assert/strict";
import { matchRank, searchTerms, remember, readIds } from "./workspaceSearch.ts";
import { TransferQueue } from "./transferQueue.ts";

test("full-width keywords and multiple fields", () => {
  const terms = searchTerms("  ＤＢ   北京 ");
  assert.deepEqual(terms, ["db", "北京"]);
  assert.equal(matchRank(terms, "db", "北京"), 3);
  assert.equal(matchRank(terms, "db", "上海"), Infinity);
  assert.equal(matchRank([], "db"), 0);
});

test("name ranks before metadata", () => {
  const ranks = ["db", "db01", "app-db", "app"].map(name => matchRank(["db"], name, "db"));
  assert.deepEqual(ranks, [0, 1, 2, 3]);
});

test("recents deduplicate, bound size and tolerate invalid storage", () => {
  const ids = Array.from({length: 35}, (_, i) => String(i)).reduce(remember, []);
  assert.equal(ids.length, 30);
  assert.deepEqual(remember(ids, "33").slice(0, 3), ["33", "34", "32"]);
  assert.deepEqual(readIds("missing"), []);
});

test("prioritize and clear preserve other servers and newly queued items", async () => {
  const queue = new TransferQueue();
  const gate = Promise.withResolvers();
  const log = [];
  const submit = (key, id) => queue.submit({key, id}, async job => {
    log.push(job.id);
    await gate.promise;
  }, () => {}, () => {});
  const running = [submit("A","1"), submit("B","2")];
  await submit("A","3");
  await submit("B","4");
  await submit("A","5");
  assert.deepEqual(queue.prioritize("5").map(x => x.id), ["5","3","4"]);
  await submit("A","6");
  assert.deepEqual(queue.clearWaiting("A", ["3","4","5"]).map(x => x.id), ["4","6"]);
  gate.resolve();
  await Promise.all(running);
  assert.deepEqual(log, ["1","2","6","4"]);
});
