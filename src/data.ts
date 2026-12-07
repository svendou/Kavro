
import { invoke } from "@tauri-apps/api/core";

export type Host = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  group: string;
  keyFile?: string;
  fingerprint?: string;
};

export type Auth = { secret: string; remember: boolean };
export type Connection = Host & Partial<Auth>;
export type Pane = { id: string; source?: string; container?: string; host?: Connection };
export type WorkspaceTab = {
  id: string;
  name: string;
  host?: Host;
  panes: Pane[];
  direction: "row" | "column";
  focusedPaneId: string;
  container?: boolean;
};
export type Entry = { name: string; dir: boolean; bytes: number | null; modified: number | null };
export type Directory = { path: string; parent: string | null; entries: Entry[] };
export type TerminalEvent = { type: "output"; bytes: number[] } | { type: "exit" };
export type OpenResult =
  | { type: "connected"; credentialWarning: string | null }
  | { type: "unverified"; fingerprint: string }
  | { type: "credential"; reason: string | null };
export type Progress = { copied: number; total: number };

export const id = () => crypto.randomUUID();
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const request = invoke;
export const hasDesktop = "__TAURI_INTERNALS__" in window;

export function readHosts(): Host[] {
  try {
    return JSON.parse(localStorage.getItem("kavro-hosts") ?? "[]");
  } catch {
    return [];
  }
}

export function bytes(value: number) {
  if (value < 1024) return `${Math.round(value)} B`;
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4);
  return `${(value / 1024 ** unit).toFixed(1)} ${["B", "KiB", "MiB", "GiB", "TiB"][unit]}`;
}
