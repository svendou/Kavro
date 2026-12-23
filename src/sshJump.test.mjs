import assert from "node:assert/strict";
import test from "node:test";
import { attachJumpConnection, jumpHostCandidates } from "./sshJump.ts";
import { buildGroupedJumpOptions } from "./sshJump.ts";

const makeHost = (id, jumpHost) => ({
  id,
  name: id,
  hostname: id + ".example.com",
  port: 22,
  username: "root",
  ...(jumpHost ? { jumpHost } : {}),
});

test("jumpHostCandidates excludes self and cycle-forming hosts", () => {
  const a = makeHost("a");
  const b = makeHost("b", "a");
  const c = makeHost("c", "b");
  const d = makeHost("d");
  const hosts = [a, b, c, d];
  assert.deepEqual(
    jumpHostCandidates("a", hosts).map((h) => h.id),
    ["d"],
  );
  assert.deepEqual(
    jumpHostCandidates("c", hosts).map((h) => h.id),
    ["a", "b", "d"],
  );
});

test("attachJumpConnection builds multi-hop chain and breaks cycles safely", () => {
  const bastion = makeHost("bastion");
  const relay = makeHost("relay", "bastion");
  const target = makeHost("target", "relay");
  const resolved = attachJumpConnection(target, [bastion, relay, target], { timeout: 15 });
  assert.equal(resolved.jump?.id, "relay");
  assert.equal(resolved.jump?.jump?.id, "bastion");
  assert.equal(resolved.jump?.jump?.jump, undefined);
});

test("attachJumpConnection ignores missing jump host", () => {
  const target = makeHost("target", "deleted-id");
  const resolved = attachJumpConnection(target, [target]);
  assert.equal(resolved.jump, undefined);
});

import {
  clearDeletedJumpHost,
  dependentJumpHosts,
  jumpHostLabel,
  resolveImportedJumpHosts,
} from "./sshJump.ts";

test("dependentJumpHosts, clearDeletedJumpHost and jumpHostLabel work cleanly", () => {
  const bastion = makeHost("bastion");
  const app = makeHost("app", "bastion");
  const db = makeHost("db", "bastion");
  const all = [bastion, app, db];
  assert.deepEqual(
    dependentJumpHosts("bastion", all).map((h) => h.id),
    ["app", "db"],
  );
  assert.equal(jumpHostLabel(app, all), "经由 bastion");
  const cleared = clearDeletedJumpHost("bastion", all);
  assert.equal(cleared.length, 2);
  assert.equal(cleared[0].jumpHost, undefined);
});

test("resolveImportedJumpHosts maps ProxyJump aliases to imported or existing host IDs", () => {
  const existing = [makeHost("corp-bastion")];
  const imported = [
    { ...makeHost("relay"), proxyJump: "corp-bastion" },
    { ...makeHost("app"), proxyJump: "root@relay:22" },
    { ...makeHost("self"), proxyJump: "self" },
  ];
  const resolved = resolveImportedJumpHosts(imported, existing);
  assert.equal(resolved[0].jumpHost, "corp-bastion");
  assert.equal(resolved[1].jumpHost, "relay");
  assert.equal(resolved[2].jumpHost, undefined);
});

import { buildSshCommand } from "./sshJump.ts";

test("buildSshCommand formats direct and multi-hop -J SSH commands", () => {
  const bastion = { ...makeHost("bastion"), port: 2222 };
  const relay = makeHost("relay", "bastion");
  const app = { ...makeHost("app", "relay"), port: 2200 };
  assert.equal(buildSshCommand(makeHost("web"), []), "ssh root@web.example.com");
  assert.equal(
    buildSshCommand(app, [bastion, relay, app]),
    "ssh -J root@bastion.example.com:2222,root@relay.example.com -p 2200 root@app.example.com",
  );
});

test("buildGroupedJumpOptions sorts by folder order and labels ungrouped hosts", () => {
  const opts = buildGroupedJumpOptions({
    candidates: [
      { id: "h1", group: "g2", name: "B" },
      { id: "h2", group: "", name: "C" },
      { id: "h3", group: "g1", name: "A" },
    ],
    folderOrderIds: ["g1", "g2"],
    folderLabel: (gid) => ({ g1: "个人", g2: "公司 / 线上" }[gid]),
    formatLabel: (h) => h.name,
  });
  assert.deepEqual(opts, [
    { value: "h3", label: "A", group: "个人" },
    { value: "h1", label: "B", group: "公司 / 线上" },
    { value: "h2", label: "C", group: "未分组" },
  ]);
});
