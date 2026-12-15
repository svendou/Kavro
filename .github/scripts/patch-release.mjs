import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const [version, ...changes] = process.argv.slice(2);
const read = path => readFileSync(path, "utf8");
const old = JSON.parse(read("package.json")).version;
const [major, minor, patch] = old.split(".");
assert.equal(version, [major, minor, Number(patch) + 1].join("."));
assert.ok(changes.length);
const files = ["package.json", "package-lock.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"];
const edits = files.map(path => {
  const original = read(path);
  const updated = path.endsWith(".json")
    ? original.replace(/^( {2}| {6})"version": "[^"]+"/gm, (line, indent, offset) =>
        offset < 200 ? line.replace('"' + old + '"', '"' + version + '"') : line)
    : original.replace('name = "kavro"\nversion = "' + old + '"', 'name = "kavro"\nversion = "' + version + '"');
  assert.notEqual(updated, original, path);
  if (path.endsWith(".json")) assert.equal(JSON.parse(updated).version, version);
  if (path === "package-lock.json") assert.equal(JSON.parse(updated).packages[""].version, version);
  return [path, updated];
});
for (const [path, data] of edits) writeFileSync(path, data);
writeFileSync("RELEASE_NOTES.md", "## Kavro v" + version + "\n\n" + changes.map(s => "- " + s + "\n").join(""));
execFileSync("git", ["add", ...files, "RELEASE_NOTES.md"]);
