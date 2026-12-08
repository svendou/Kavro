import { invoke } from "@tauri-apps/api/core";

export const syncable = (key: string) => ["kavro-hosts", "kavro-layout", "kavro-docker-launch", "kavro-preferences"].includes(key)
  || ["kavro-host:", "kavro-group:", "kavro-command:", "kavro-command-folder:"].some((prefix) => key.startsWith(prefix));
const allowed = (key: string) => syncable(key) || ["kavro-sync-target", "kavro-window-bounds", "kavro-ssh-window-bounds"].includes(key);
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

function applyConfig(changes: Record<string, unknown>, deleted: string[]) {
  for (const [key, value] of Object.entries(changes)) localStorage.setItem(key, JSON.stringify(value));
  for (const key of deleted) localStorage.removeItem(key);
}

export function updateConfig(changes: Record<string, unknown>, deleted: string[] = []) {
  applyConfig(changes, deleted);
  if (persistent) {
    pending = pending.then(() => invoke<void>("patch_config", { changes, deleted })).catch((error) => {
      window.dispatchEvent(new CustomEvent("kavro-config-error", { detail: String(error) }));
    });
  }
}

export async function commitConfig(changes: Record<string, unknown>, deleted: string[]) {
  if ("__TAURI_INTERNALS__" in window) {
    if (!persistent) throw new Error("配置文件尚未初始化");
    const write = pending.then(() => invoke<void>("patch_config", { changes, deleted }));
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
  delete portable["kavro-layout"];
  const preferences = portable["kavro-preferences"];
  if (preferences && typeof preferences === "object") {
    const value = JSON.parse(JSON.stringify(preferences));
    delete value.hotkeys;
    delete value.hotkeyPlatform;
    delete value.windowMode;
    delete value.windowPreset;
    delete value.windowCustomSize;
    delete value.rememberOnResize;
    delete value.networkProxy;
    if (value.terminal) {
      delete value.terminal.logDirectory;
      delete value.terminal.logEnabled;
      delete value.terminal.middleClick;
    }
    if (value.sftp) delete value.sftp.localPath;
    portable["kavro-preferences"] = value;
  }
  return portable;
}

export async function replaceSnapshot(snapshot: Record<string, unknown>, local = false) {
  await finishConfigWrites();
  const previous = configSnapshot();
  const portable = local ? snapshot : withDevicePreferences(snapshot, previous);
  await invoke("restore_config", { snapshot: portable });
  for (const key of Object.keys(previous)) if (!Object.hasOwn(portable, key)) localStorage.removeItem(key);
  for (const [key, value] of Object.entries(portable)) localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event("kavro-config-restored"));
}

export function withDevicePreferences(snapshot: Record<string, unknown>, previous: Record<string, unknown>) {
  const portable = portableSnapshot(snapshot);
  type LocalPreferences = {
    hotkeys?: unknown;
    windowMode?: unknown;
    windowPreset?: unknown;
    windowCustomSize?: unknown;
    rememberOnResize?: unknown;
    networkProxy?: unknown;
    hotkeyPlatform?: unknown;
    terminal?: { logDirectory?: string; logEnabled?: boolean; middleClick?: string };
    sftp?: { localPath?: string };
  };
  const active = previous["kavro-preferences"] as LocalPreferences | undefined;
  const incoming = portable["kavro-preferences"] as LocalPreferences | undefined;
  if (active) {
    portable["kavro-preferences"] = {
      ...incoming,
      hotkeys: active.hotkeys,
      windowMode: active.windowMode,
      windowPreset: active.windowPreset,
      windowCustomSize: active.windowCustomSize,
      rememberOnResize: active.rememberOnResize,
      networkProxy: active.networkProxy,
      hotkeyPlatform: active.hotkeyPlatform,
      terminal: { ...incoming?.terminal, logDirectory: active.terminal?.logDirectory,
        logEnabled: active.terminal?.logEnabled, middleClick: active.terminal?.middleClick },
      sftp: { ...incoming?.sftp, localPath: active.sftp?.localPath },
    };
  }
  if (previous["kavro-layout"]) portable["kavro-layout"] = previous["kavro-layout"];
  return portable;
}
