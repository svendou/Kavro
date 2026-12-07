
import { invoke } from "@tauri-apps/api/core";
import type { Split } from "./splits";
import { updateConfig } from "./settings";

export type Host = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  group: string;
  keyFile?: string;
  agent?: boolean;
  fingerprint?: string;
};

export type Auth = { secret: string; remember: boolean };
export type Connection = Host & Partial<Auth>;
export type Pane = { id: string; source?: string; container?: string; host?: Connection };
export type WorkspaceTab = {
  id: string;
  name: string;
  host: Host;
  panes: Pane[];
  tree: Split;
  focusedPaneId: string;
  container?: boolean;
};
export type Entry = { name: string; dir: boolean; bytes: number | null; modified: number | null };
export type Directory = { path: string; parent: string | null; entries: Entry[] };
export type TerminalEvent = { type: "output"; bytes: number[] } | { type: "exit"; normal: boolean } | { type: "warning"; message: string };
export type OpenResult =
  | { type: "connected"; credentialWarning: string | null }
  | { type: "unverified"; fingerprint: string; changed: boolean }
  | { type: "credential"; reason: string | null };
export type Progress = { copied: number; total: number };

export const id = () => crypto.randomUUID();
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const request = invoke;
export const hasDesktop = "__TAURI_INTERNALS__" in window;

export const hostPrefix = "kavro-host:";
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
  return Array.from(hosts.values());
}

export function writeHost(profile: string, host: Host | null) {
  updateConfig({ [hostPrefix + profile]: host });
}

export function readGroups() {
  return Object.keys(localStorage).filter((key) => key.startsWith(groupPrefix)).map((key) => key.slice(groupPrefix.length));
}

export function bytes(value: number) {
  if (value < 1024) return `${Math.round(value)} B`;
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4);
  return `${(value / 1024 ** unit).toFixed(1)} ${["B", "KiB", "MiB", "GiB", "TiB"][unit]}`;
}
