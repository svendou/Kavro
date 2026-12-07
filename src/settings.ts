import { invoke } from "@tauri-apps/api/core";

export const syncable = (key: string) => ["kavro-hosts", "kavro-layout", "kavro-docker-launch", "kavro-preferences"].includes(key)
  || ["kavro-host:", "kavro-group:", "kavro-command:", "kavro-command-folder:"].some((prefix) => key.startsWith(prefix));
const allowed = (key: string) => syncable(key) || key === "kavro-sync-target";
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

export function configSnapshot() {
  const snapshot: Record<string, unknown> = {};
  for (const key of Object.keys(localStorage).filter(syncable).sort()) {
    snapshot[key] = JSON.parse(localStorage.getItem(key) ?? "null");
  }
  return snapshot;
}

export async function replaceSnapshot(snapshot: Record<string, unknown>) {
  await finishConfigWrites();
  await invoke("restore_config", { snapshot });
  const previous = configSnapshot();
  for (const key of Object.keys(previous)) if (!Object.hasOwn(snapshot, key)) localStorage.removeItem(key);
  for (const [key, value] of Object.entries(snapshot)) localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event("kavro-config-restored"));
}
