
import { invoke } from "@tauri-apps/api/core";
import type { Folder } from "./folders";
import type { ExpiryRenewal } from "./expiry";
import type { Split } from "./splits";
import { updateConfig } from "./settings";

export type Host = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  group: string;
  order?: number;
  createdAt?: string;
  expiresAt?: string;
  expiryRenewal?: ExpiryRenewal;
  note?: string;
  keyFile?: string;
  agent?: boolean;
  fingerprint?: string;
  jumpHost?: string;
  colorTag?: string;
};

export type Auth = { secret: string; remember: boolean };
export type Connection = Host & Partial<Auth> & { previousFingerprint?: string; jump?: Connection };
export type Pane = { zoomSize?: number; id: string; source?: string; waitingForSource?: boolean; container?: string; host?: Connection; local?: boolean; freshTransport?: boolean };
export type WorkspaceTab = {
  pinned?: boolean;
  id: string;
  name: string;
  host?: Host;
  panes: Pane[];
  tree: Split;
  focusedPaneId: string;
  customName?: boolean;
  container?: boolean;
};
export type Entry = { name: string; dir: boolean; bytes: number | null; modified: number | null };
export type Directory = { path: string; parent: string | null; entries: Entry[] };
export type OpenResult =
  | { type: "connected"; credentialWarning: string | null }
  | { type: "unverified"; fingerprint: string; changed: boolean }
  | { type: "credential"; reason: string | null };
export type Progress = { copied: number; total: number; completedFiles: number; transferredBytes: number; totalFiles?: number; totalBytes?: number; activeFiles?: string[]; recentDone?: string[] };

export const id = () => crypto.randomUUID();
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const request = invoke;
export const hasDesktop = "__TAURI_INTERNALS__" in window;

export const isWindows = /Windows/i.test(navigator.userAgent);

// Wry reports native pixels on Windows and view coordinates on GTK and AppKit.
export function nativeDropPoint({ x, y }: { x: number; y: number }) {
  const scale = isWindows ? window.devicePixelRatio : 1;
  return { x: x / scale, y: y / scale };
}

export const hostPrefix = "kavro-host:";
export const hostDragType = "application/x-kavro-profile";
export const assetFolderDragType = "application/x-kavro-asset-folder";
export const rootGroup = "根目录";
export const groupPrefix = "kavro-group:";
export function readHosts(): Host[] {
  const hosts = new Map<string, Host>();
  try {
    const legacy = JSON.parse(localStorage.getItem("kavro-hosts") ?? "[]") as Host[];
    for (const host of legacy) hosts.set(host.id, host);
  } catch { /* Each current profile is stored separately. */ }
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(hostPrefix)) continue;
    const host: Host | null = JSON.parse(localStorage.getItem(key) ?? "null");
    if (host) hosts.set(host.id, host);
    else hosts.delete(key.slice(hostPrefix.length));
  }
  return Array.from(hosts.values(), (host) => host.group ? host : { ...host, group: rootGroup })
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
}

export function moveItem<T extends { id: string }>(items: T[], moved: string, target: string): T[] | undefined {
  const from = items.findIndex((item) => item.id === moved);
  const to = items.findIndex((item) => item.id === target);
  if (from < 0 || to < 0 || from === to) return;
  const order = [...items];
  const [item] = order.splice(from, 1);
  order.splice(to, 0, item);
  return order;
}

export function writeHost(profile: string, host: Host | null) {
  updateConfig({ [hostPrefix + profile]: host });
}

export function readGroups(): Folder[] {
  const groups = new Map<string, Folder>();
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(groupPrefix) || key === groupPrefix + rootGroup) continue;
    const id = key.slice(groupPrefix.length);
    let saved: Partial<Folder> | null = null;
    try { saved = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* Legacy keys still label their folders. */ }
    groups.set(id, {
      id, name: typeof saved?.name === "string" ? saved.name : id,
      parent: typeof saved?.parent === "string" ? saved.parent : undefined,
      order: Number.isFinite(saved?.order) ? saved?.order : undefined,
    });
  }
  for (const host of readHosts()) {
    if (host.group !== rootGroup && !groups.has(host.group)) groups.set(host.group, { id: host.group, name: host.group });
  }
  return [...groups.values()];
}

export function bytes(value: number) {
  if (value < 1024) return `${Math.round(value)} B`;
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4);
  return `${(value / 1024 ** unit).toFixed(1)} ${["B", "KiB", "MiB", "GiB", "TiB"][unit]}`;
}
