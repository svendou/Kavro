import test from "node:test";
import assert from "node:assert/strict";
import { childPath, fileEntryType, filePathParts } from "./fileDockUtils.ts";

test("childPath handles POSIX and Windows separators", () => {
  assert.equal(childPath("/var/log", "app.log", true), "/var/log/app.log");
  assert.equal(childPath("/var/log/", "app.log", true), "/var/log/app.log");
  assert.equal(childPath("C:\\Users", "demo", false), "C:\\Users\\demo");
  assert.equal(childPath("C:\\", "demo", false), "C:\\demo");
});

test("filePathParts splits POSIX, Windows drive, and special root paths", () => {
  assert.deepEqual(filePathParts("/opt/Kavro", false), [
    { name: "/", path: "/" },
    { name: "opt", path: "/opt" },
    { name: "Kavro", path: "/opt/Kavro" },
  ]);
  assert.deepEqual(filePathParts("此电脑", true), [{ name: "此电脑", path: "此电脑" }]);
  assert.deepEqual(filePathParts("C:/Users/me", true), [
    { name: "C:", path: "C:\\" },
    { name: "Users", path: "C:\\Users" },
    { name: "me", path: "C:\\Users\\me" },
  ]);
});

test("fileEntryType detects folder, extension, and plain file", () => {
  assert.equal(fileEntryType({ dir: true, name: "src" }), "文件夹");
  assert.equal(fileEntryType({ dir: false, name: "notes.md" }), "MD");
  assert.equal(fileEntryType({ dir: false, name: "Makefile" }), "文件");
});
