import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { message, request } from "./data";
import { commitConfig, portableSnapshot, readConfigRevision, replaceSnapshot } from "./settings";
import type { ConfigRevision } from "./settings";
import { decryptSnapshot, encryptSnapshot, passwordBackupKey, splitPasswordBackup } from "./syncCrypto";
import { applySyncKeys, fingerprintSnapshot, normalizeSnapshot, planSync } from "./syncPlan";
import type { Fingerprints, Snapshot } from "./syncPlan";

export const syncIntervals = [0, 1, 3, 6, 9, 12, 24] as const;
type SyncInterval = typeof syncIntervals[number];
export type AutoSyncSchedule = { pull: SyncInterval; push: SyncInterval };
type Checkpoint = { scope: string; values: Fingerprints };
type SyncStatus = { text: string; error?: boolean; time: number };
type SyncTimers = { repository: string; interval: SyncInterval; uploadDue: number };
export type SavedGitHub = { token: string; repository: string | null };
export type RemoteBackup = { branch: string; snapshot: { sha: string; content: string } | null };

export const syncTargetKey = "kavro-sync-target";
export const syncConnectionChanged = "kavro-sync-connection-changed";
const scheduleKey = "kavro-sync-schedule";
const checkpointKey = "kavro-sync-checkpoint";
const statusKey = "kavro-sync-status";
const timersKey = "kavro-sync-timers";
const hour = 60 * 60 * 1000;

function readLocal<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined; }
  catch { return undefined; }
}

function readSchedule(): AutoSyncSchedule {
  const stored = readLocal<AutoSyncSchedule>(scheduleKey);
  return {
    pull: stored && syncIntervals.includes(stored.pull) ? stored.pull : 0,
    push: stored && syncIntervals.includes(stored.push) ? stored.push : 1,
  };
}

export function readSyncTarget() {
  const target = readLocal<unknown>(syncTargetKey);
  return typeof target === "string" ? target : "";
}

function syncScope(path: string, repository: string, branch: string) {
  return JSON.stringify([path, repository.trim().toLowerCase(), branch]);
}

export function syncSnapshot(snapshot: Snapshot) {
  return normalizeSnapshot(portableSnapshot(snapshot));
}

async function saveCheckpoint(before: ConfigRevision, key: string, values: Fingerprints, expected: unknown) {
  await commitConfig({ [key]: values }, [], { expectedPath: before.path, expectedValues: { [key]: expected ?? null } });
}

export async function recordSyncedSnapshot(before: ConfigRevision, repository: string, branch: string, snapshot: Snapshot) {
  const values = await fingerprintSnapshot(syncSnapshot(snapshot));
  const key = checkpointKey + ":" + syncScope(before.path, repository, branch);
  await saveCheckpoint(before, key, values, before.syncCheckpoints[key]);
}

let cloudBusy = false;
export function beginCloudOperation() {
  if (cloudBusy) return;
  cloudBusy = true;
  return () => { cloudBusy = false; };
}

async function synchronize(pull: boolean, push: boolean, proxy: string, saved: SavedGitHub,
  repository: string, stillEnabled: () => boolean) {
  const before = await readConfigRevision();
  if (!saved.repository && before.legacySyncTarget?.trim() !== repository) return undefined;
  const password = await request<string | null>("sync_saved_passphrase", { background: true });
  if (!stillEnabled()) return undefined;
  if (!password) throw new Error("自动同步需要在本机记住加密口令");
  const endpoint = { repository, token: saved.token, proxy };
  const { branch, snapshot } = await request<RemoteBackup>("github_read", endpoint);
  const decrypted = snapshot ? splitPasswordBackup(await decryptSnapshot(snapshot.content, password)) : undefined;
  const remote = decrypted ? syncSnapshot(decrypted.config) : {};
  if (!stillEnabled()) return undefined;
  const scope = syncScope(before.path, repository, branch);
  const scopedKey = checkpointKey + ":" + scope;
  const legacy = before.syncCheckpoints[checkpointKey] as Checkpoint | undefined;
  let checkpoint = before.syncCheckpoints[scopedKey] as Fingerprints | undefined;
  const baseline = checkpoint ?? (legacy?.scope === scope ? legacy.values : undefined);
  if (!snapshot && baseline) throw new Error("云端备份文件已找不到，请检查同步仓库");
  if (!snapshot && !push) return "仓库还没有加密备份";
  const local = syncSnapshot(before.values);
  const [localPrints, remotePrints] = await Promise.all([fingerprintSnapshot(local), fingerprintSnapshot(remote)]);
  const { pullKeys, pushKeys, conflicts, nextBase } = planSync(localPrints, remotePrints, baseline ?? {}, pull, push);
  if (!stillEnabled()) return undefined;
  if (pullKeys.length) {
    const restored = await replaceSnapshot(applySyncKeys(local, remote, pullKeys), before, { automatic: true, account: saved });
    if (!restored) return undefined;
    if (pushKeys.length) {
      const pulledBase = { ...nextBase };
      for (const key of pushKeys) {
        const agreed = baseline?.[key];
        if (agreed === undefined) delete pulledBase[key];
        else pulledBase[key] = agreed;
      }
      await saveCheckpoint(before, scopedKey, pulledBase, checkpoint);
      checkpoint = pulledBase;
    }
  }
  if (push && (pushKeys.length || !snapshot)) {
    if (!stillEnabled()) return undefined;
    const next = applySyncKeys(remote, local, pushKeys);
    const passwords = decrypted?.passwords
      ? await request<Record<string, unknown>>("match_sync_passwords", { snapshot: next, passwords: decrypted.passwords }) : undefined;
    const content = await encryptSnapshot(passwords && Object.keys(passwords).length
      ? { ...next, [passwordBackupKey]: passwords } : next, password);
    const latest = await readConfigRevision();
    const latestPrints = await fingerprintSnapshot(syncSnapshot(latest.values));
    if (latest.path !== before.path || latest.legacySyncTarget !== before.legacySyncTarget
      || pushKeys.some((key) => latestPrints[key] !== localPrints[key])) {
      throw new Error("本机配置刚刚更新，将在下次自动同步时上传");
    }
    if (!stillEnabled()) return undefined;
    await request("github_write", { repository, proxy, branch, sha: snapshot?.sha, content, account: saved });
  }
  if (!stillEnabled()) return undefined;
  await saveCheckpoint(before, scopedKey, nextBase, checkpoint);
  const counts = [pullKeys.length ? "拉取 " + pullKeys.length + " 项" : "",
    pushKeys.length ? "上传 " + pushKeys.length + " 项" : ""].filter(Boolean).join("，");
  return (counts || "已检查同步状态") + (conflicts.length ? " · " + conflicts.length + " 项冲突保留两端版本" : "");
}

export function useAutomaticSync(active: boolean, proxy: string, editing: boolean) {
  const [schedule, setSchedule] = useState(readSchedule);
  const [status, setStatus] = useState(() => readLocal<SyncStatus>(statusKey));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    function restoreSchedule() {
      const next = readSchedule();
      setSchedule((previous) => previous.pull === next.pull && previous.push === next.push ? previous : next);
    }
    const refresh = (event: StorageEvent) => {
      if (event.key === scheduleKey) restoreSchedule();
      if (event.key === statusKey) setStatus(readLocal<SyncStatus>(statusKey));
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("kavro-config-restored", restoreSchedule);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("kavro-config-restored", restoreSchedule);
    };
  }, []);
  const current = useRef({ active, proxy, editing, schedule });
  current.current = { active, proxy, editing, schedule };
  const deadlines = useRef({ pull: 0, push: 0 });
  const target = useRef("");
  const previous = useRef<AutoSyncSchedule | undefined>(undefined);
  const running = useRef(false);

  const connectionVersion = useRef(0);

  async function run() {
    const options = current.current;
    if (!options.active || running.current || options.editing || !(options.schedule.push || options.schedule.pull)) return;
    running.current = true;
    const version = connectionVersion.current;
    const stillEnabled = () => current.current.active && current.current.schedule === options.schedule
      && !current.current.editing && connectionVersion.current === version;
    try {
      const saved = await request<SavedGitHub | null>("github_saved_token", { background: true });
      if (!saved || !stillEnabled()) return;
      const repository = saved.repository ?? readSyncTarget().trim();
      if (repository) await runForAccount(saved, repository, options, stillEnabled);
    } catch (error) {
      if (stillEnabled()) setStatus({ text: message(error), error: true, time: Date.now() });
    } finally {
      running.current = false;
    }
  }

  async function runForAccount(saved: SavedGitHub, repository: string, options: typeof current.current,
    stillEnabled: () => boolean) {
    const now = Date.now();
    if (repository !== target.current) {
      target.current = repository;
      previous.current = undefined;
    }
    if (!previous.current || previous.current.pull !== options.schedule.pull) {
      deadlines.current.pull = options.schedule.pull ? now : Infinity;
    }
    if (!previous.current || previous.current.push !== options.schedule.push) {
      const timer = readLocal<SyncTimers>(timersKey);
      deadlines.current.push = !options.schedule.push ? Infinity
        : timer?.repository === repository && timer.interval === options.schedule.push
          ? timer.uploadDue : now + options.schedule.push * hour;
    }
    function saveUploadTimer() {
      if (!options.schedule.push) return;
      try { localStorage.setItem(timersKey, JSON.stringify({ repository, interval: options.schedule.push, uploadDue: deadlines.current.push })); }
      catch { /* The in-memory timer remains active. */ }
    }
    saveUploadTimer();
    previous.current = options.schedule;
    const pull = now >= deadlines.current.pull;
    const push = now >= deadlines.current.push;
    if (!pull && !push) return;
    const finish = beginCloudOperation();
    if (!finish) return;
    setBusy(true);
    let result: SyncStatus | undefined;
    let advanceTimers = true;
    try {
      const text = await synchronize(pull, push, options.proxy, saved, repository, stillEnabled);
      advanceTimers = text !== undefined;
      if (text) result = { text, time: Date.now() };
    } catch (error) {
      result = { text: message(error), error: true, time: Date.now() };
    } finally {
      const completed = Date.now();
      advanceTimers &&= stillEnabled();
      if (advanceTimers && pull) deadlines.current.pull = options.schedule.pull ? completed + options.schedule.pull * hour : Infinity;
      if (advanceTimers && push) {
        deadlines.current.push = options.schedule.push ? completed + options.schedule.push * hour : Infinity;
        saveUploadTimer();
      }
      if (result && advanceTimers) {
        try { localStorage.setItem(statusKey, JSON.stringify(result)); } catch { /* Status can remain in memory. */ }
        setStatus(result);
      }
      setBusy(false);
      finish();
    }
  }

  useEffect(() => {
    if (!active || editing) return;
    void run();
    const interval = window.setInterval(() => void run(), 30_000);
    const focus = () => { void run(); };
    const refreshConnection = () => {
      connectionVersion.current += 1;
      if (current.current.schedule.pull) deadlines.current.pull = 0;
      void run();
    };
    const listener = listen(syncConnectionChanged, refreshConnection);
    window.addEventListener("focus", focus);
    window.addEventListener(syncConnectionChanged, refreshConnection);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", focus);
      window.removeEventListener(syncConnectionChanged, refreshConnection);
      void listener.then((unlisten) => unlisten());
    };
  }, [active, editing, schedule, proxy]);

  function update(direction: keyof AutoSyncSchedule, interval: SyncInterval) {
    const next = { ...schedule, [direction]: interval };
    if (direction === "push") {
      try { localStorage.removeItem(timersKey); } catch { /* The in-memory timer remains active. */ }
    }
    setSchedule(next);
    void commitConfig({ [scheduleKey]: next }, []).catch((error) => {
      setSchedule(readSchedule());
      setStatus({ text: message(error), error: true, time: Date.now() });
    });
  }

  return { schedule, update, status, busy };
}

export type AutomaticSync = ReturnType<typeof useAutomaticSync>;
