import { invoke } from "@tauri-apps/api/core";

import type { SavedGitHub } from "./automaticSync";
import configFields from "./configFields.json";
import { cleanProfiles, recoverProfiles, savedKey, portableProfiles, restoreProfiles } from "./dbProfiles";

export const syncable = (key: string) => configFields.snapshotKeys.includes(key)
  || configFields.snapshotPrefixes.some((prefix) => key.startsWith(prefix));
const allowed = (key: string) => syncable(key) || configFields.localKeys.includes(key)
  || configFields.localPrefixes.some((prefix) => key.startsWith(prefix));
let persistent = false;
let pending = Promise.resolve();
let restorePatches: { changes: Record<string, unknown>; deleted: string[] }[] | undefined;

export type ConfigRevision = {
  path: string; values: Record<string, unknown>; legacySyncTarget: string | null; syncCheckpoints: Record<string, unknown>;
};

export async function readConfigRevision(): Promise<ConfigRevision> {
  await finishConfigWrites();
  return invoke("read_config_revision");
}

export async function initConfig() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const legacy: Record<string, unknown> = {};
  for (const key of Object.keys(localStorage).filter(allowed)) {
    try { legacy[key] = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { continue; }
  }
  if(Object.hasOwn(legacy,savedKey))legacy[savedKey]=recoverProfiles(legacy[savedKey]);
  const values = await invoke<Record<string, unknown>>("load_config", { legacy });
  const source=Object.hasOwn(values,savedKey)?values[savedKey]:legacy[savedKey];
  const recovered=source===undefined?undefined:recoverProfiles(source);
  if (recovered && JSON.stringify(values[savedKey])!==JSON.stringify(recovered)) {
    const changes = { [savedKey]:recovered };
    await invoke("patch_config",{changes,deleted:[]});
    Object.assign(values,changes);
  }
  for (const key of Object.keys(legacy)) {
    if (!Object.hasOwn(values, key)) localStorage.removeItem(key);
  }
  for (const [key, value] of Object.entries(values)) {
    if (allowed(key)) localStorage.setItem(key, JSON.stringify(value));
  }
  persistent = true;
}

function applyConfig(changes: Record<string, unknown>, deleted: string[]) {
  for (const [key, value] of Object.entries(changes)) localStorage.setItem(key, JSON.stringify(value));
  for (const key of deleted) localStorage.removeItem(key);
}

export function updateConfig(changes: Record<string, unknown>, deleted: string[] = []) {
  applyConfig(changes, deleted);
  restorePatches?.push({ changes, deleted });
  if (persistent) {
    pending = pending.then(() => invoke<void>("patch_config", { changes, deleted })).catch((error) => {
      window.dispatchEvent(new CustomEvent("kavro-config-error", { detail: String(error) }));
    });
  }
}

export async function commitConfig(changes: Record<string, unknown>, deleted: string[],
  { expectedPath, expectedValues }: { expectedPath?: string; expectedValues?: Record<string, unknown> } = {}) {
  if ("__TAURI_INTERNALS__" in window) {
    if (!persistent) throw new Error("配置文件尚未初始化");
    const write = pending.then(() => invoke<void>("patch_config", { changes, deleted, expectedPath, expectedValues }));
    pending = write.catch(() => undefined);
    await write;
  }
  applyConfig(changes, deleted);
}

export function finishConfigWrites() { return pending; }

export function configSnapshot() {
  const snapshot: Record<string, unknown> = {};
  for (const key of Object.keys(localStorage).filter(syncable).sort()) {
    snapshot[key] = JSON.parse(localStorage.getItem(key) ?? "null");
  }
  return snapshot;
}

export function portableSnapshot(snapshot: Record<string, unknown>) {
  const portable = { ...snapshot };
  if (Object.hasOwn(portable,savedKey)) portable[savedKey]=portableProfiles(portable[savedKey]);
  delete portable["kavro-layout"];
  const preferences = portable["kavro-preferences"];
  if (preferenceRecord(preferences)) {
    const value = structuredClone(preferences);
    for (const [section, fields] of Object.entries(configFields.devicePreferences)) {
      const record = section ? value[section] : value;
      if (preferenceRecord(record)) {
        for (const field of fields) delete record[field];
      }
    }
    portable["kavro-preferences"] = value;
  }
  return portable;
}

export async function replaceSnapshot(snapshot: Record<string, unknown>, expected: ConfigRevision,
  { local = false, automatic = false, account }: { local?: boolean; automatic?: boolean; account?: SavedGitHub } = {}) {
  if (restorePatches) throw new Error("正在恢复配置");
  const patches: { changes: Record<string, unknown>; deleted: string[] }[] = [];
  restorePatches = patches;
  const write = pending.then(async () => {
    const portable = local ? snapshot : withDevicePreferences(snapshot, expected.values);
    const restored = await invoke<boolean>("restore_config", { snapshot: portable, expected, automatic, account });
    if (!restored) return false;
    const deleted = Object.keys(localStorage).filter((key) => syncable(key) && !Object.hasOwn(portable, key));
    applyConfig(portable, deleted);
    for (const patch of patches) applyConfig(patch.changes, patch.deleted);
    return true;
  });
  pending = write.then(() => undefined, () => undefined);
  let restored: boolean;
  try {
    restored = await write;
  } finally {
    restorePatches = undefined;
  }
  if (restored) window.dispatchEvent(new Event("kavro-config-restored"));
  return restored;
}

function preferenceRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function withDevicePreferences(snapshot: Record<string, unknown>, previous: Record<string, unknown>) {
  const portable = portableSnapshot(snapshot);
  if(Object.hasOwn(portable,savedKey))portable[savedKey]=restoreProfiles(portable[savedKey],previous[savedKey]);
  if(!Object.hasOwn(portable,savedKey) && previous[savedKey]) portable[savedKey]=cleanProfiles(previous[savedKey]);
  const active = previous["kavro-preferences"];
  const incoming = portable["kavro-preferences"];
  if (preferenceRecord(active)) {
    const next = preferenceRecord(incoming) ? incoming : {};
    for (const [section, fields] of Object.entries(configFields.devicePreferences)) {
      const source = section ? active[section] : active;
      if (!preferenceRecord(source)) continue;
      const existing = section ? next[section] : next;
      const target = preferenceRecord(existing) ? existing : {};
      for (const field of fields) {
        if (Object.hasOwn(source, field)) target[field] = source[field];
      }
      if (section) next[section] = target;
    }
    portable["kavro-preferences"] = next;
  }
  if (previous["kavro-layout"]) portable["kavro-layout"] = previous["kavro-layout"];
  return portable;
}
