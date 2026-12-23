import test from "node:test";
import assert from "node:assert/strict";
import { nextSuggestionWord, pickTerminalSuggestion, recordHostCommand } from "./terminalSuggest.ts";

test("prioritizes same-cwd history over older global history", () => {
  let list = [];
  list = recordHostCommand(list, "docker compose logs -f", "/opt/app-a", 1000);
  list = recordHostCommand(list, "docker compose restart", "/opt/app-b", 2000);
  const inA = pickTerminalSuggestion({
    prefix: "do",
    cwd: "/opt/app-a",
    sessionHistory: [],
    hostHistory: list,
    favorites: [],
    common: ["docker ps"],
  });
  assert.equal(inA, "cker compose logs -f");
});

test("skips sensitive commands and extracts single-word step", () => {
  const list = recordHostCommand([], "export API_KEY=secret123", "/root", 1000);
  assert.equal(list.length, 0);
  assert.equal(nextSuggestionWord(" /opt/amazon-spider/src"), " /opt/");
  assert.equal(nextSuggestionWord("compose restart"), "compose");
});

test("keeps same command isolated per cwd without overwriting", () => {
  let list = [];
  list = recordHostCommand(list, "npm run dev", "/opt/web-a", 1000);
  list = recordHostCommand(list, "npm run dev", "/opt/web-b", 2000);
  assert.equal(list.length, 2);
  assert.equal(list.filter((e) => e.cwd === "/opt/web-a").length, 1);
  assert.equal(list.filter((e) => e.cwd === "/opt/web-b").length, 1);
});
