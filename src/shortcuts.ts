import { commandParameters } from "./commandParameters";
import { scriptFilename, scriptInterpreter } from "./scriptType";
import type { ScriptType } from "./scriptType";

export type Command = {
  id: string; name: string; text: string; scriptType?: ScriptType; autoScriptType?: boolean; folder?: string;
  favorite?: boolean; order?: number; favoriteOrder?: number;
};
export function usesParameters(type?: ScriptType) {
  return type === undefined || type === "sh" || type === "bash";
}
export const commandPrefix = "kavro-command:";
export function readItems<T>(prefix: string) {
  return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
    try {
      const item = JSON.parse(localStorage.getItem(key) ?? "null");
      return item && typeof item.id === "string" && typeof item.name === "string" ? [item as T] : [];
    } catch { return []; }
  }).sort((a, b) => (a as { name: string }).name.localeCompare((b as { name: string }).name));
}
export function shortcutSuggestions() {
  return readItems<Command>(commandPrefix).filter((command) => command.favorite && !command.scriptType && typeof command.text === "string"
    && /^[ -~]{2,512}$/.test(command.text) && !commandParameters(command.text).length).map((command) => command.text.trim());
}
function readRunnableShortcuts() {
  return readItems<Command>(commandPrefix).filter((item): item is Command & { scriptType: ScriptType } =>
    item.scriptType !== undefined && Boolean(scriptInterpreter(item.scriptType)) && typeof item.text === "string");
}

export function runnableShortcuts() {
  return readRunnableShortcuts().map(({ id, name, scriptType }) => ({ id, name: scriptFilename(name, scriptType) }));
}

export function findRunnableShortcut(id: string) {
  return readRunnableShortcuts().find((item) => item.id === id);
}
