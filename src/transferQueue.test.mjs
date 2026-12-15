import test from "node:test";
import assert from "node:assert/strict";
import { TransferQueue, remainingJob, checkTransfer } from "./transferQueue.ts";

test("recheck original session on disconnect and reconnect", () => {
  const online = { original: true, other: true };
  const check = () => checkTransfer(false, online.original);
  check();
  online.original = false;
  assert.throws(check, /断开/);
  delete online.original;
  assert.throws(check, /断开/);
  online.original = true;
  assert.doesNotThrow(check);
});

test("cancellation takes priority even if the session disconnects", () => {
  for (const online of [true, false]) assert.throws(() => checkTransfer(true, online), /取消/);
});

test("a partially copied directory remains a retry target", () => {
  const directory = { name: "photos", session: "A" };
  const job = { targets: [{ name: "done" }, directory, { name: "next" }] };
  assert.deepEqual(remainingJob(job, 1).targets, [directory, job.targets[2]]);
});

const noop = () => {};
test("unexpected worker rejection reports the job and does not strand its successors", async () => {
  const queue = new TransferQueue();
  const log = [];
  const submit = id => queue.submit({ key: "A", id }, async job => {
    log.push(job.id);
    if (job.id === "2") throw Error("failed");
  }, noop, () => log.push("idle"), (job, error) => log.push(job.id + error.message));
  await Promise.all(["1", "2", "3"].map(submit));
  await submit("4");
  assert.deepEqual(log, ["1", "2", "2failed", "3", "idle", "4", "idle"]);
});
test("20 jobs run in order with one owner until idle", async () => {
  const queue = new TransferQueue();
  const log = [];
  const ids = Array.from({ length: 20 }, (_, i) => String(i));
  await Promise.all(ids.map(id => queue.submit({ key: "A", id }, async job => {
    log.push(job.id);
    await Promise.resolve();
    log.push("done");
  }, noop, () => log.push("idle"))));
  assert.deepEqual(log, [...ids.flatMap(id => [id, "done"]), "idle"]);
});

test("B runs while A is blocked and removal preserves A order", async () => {
  const queue = new TransferQueue();
  const gate = Promise.withResolvers();
  const log = [];
  const submit = (key, id) => queue.submit({ key, id }, async job => {
    log.push(job.id);
    if (job.id === "1") await gate.promise;
  }, noop, noop);
  const first = submit("A", "1");
  await submit("A", "2");
  await submit("A", "3");
  await submit("B", "4");
  assert.deepEqual(log, ["1", "4"]);
  assert.deepEqual(queue.remove("2"), [{ key: "A", id: "3" }]);
  gate.resolve();
  await first;
  assert.deepEqual(log, ["1", "4", "3"]);
});

test("retry keeps original server and session, excluding completed and skipped entries", () => {
  const targets = ["done", "skipped", "failed", "pending"].map(name => ({ session: "pane1", name }));
  const job = { key: "A", server: "alpha", targets };
  assert.deepEqual(remainingJob(job, 2), { ...job, targets: [targets[2], targets[3]] });
  assert.equal(job.targets.length, 4);
});
