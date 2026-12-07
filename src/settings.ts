import { invoke } from "@tauri-apps/api/core";

const allowed = (key: string) => ["kavro-hosts", "kavro-layout", "kavro-docker-launch"].includes(key)
  || ["kavro-host:", "kavro-group:", "kavro-command:"].some((prefix) => key.startsWith(prefix));
let persistent = false;
let pending = Promise.resolve();

export async function initConfig() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const legacy: Record<string, unknown> = {};
  for (const key of Object.keys(localStorage).filter(allowed)) {
    try { legacy[key] = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { continue; }
  }
  const values = await invoke<Record<string, unknown>>("load_config", { legacy });
  for (const key of Object.keys(legacy)) {
    if (!Object.hasOwn(values, key)) localStorage.removeItem(key);
  }
  for (const [key, value] of Object.entries(values)) {
    if (allowed(key)) localStorage.setItem(key, JSON.stringify(value));
  }
  persistent = true;
}

export function updateConfig(changes: Record<string, unknown>, deleted: string[] = []) {
  for (const [key, value] of Object.entries(changes)) localStorage.setItem(key, JSON.stringify(value));
  for (const key of deleted) localStorage.removeItem(key);
  if (persistent) {
    pending = pending.then(() => invoke<void>("patch_config", { changes, deleted })).catch((error) => {
      window.dispatchEvent(new CustomEvent("kavro-config-error", { detail: String(error) }));
    });
  }
}

export function finishConfigWrites() { return pending; }
