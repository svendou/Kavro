import { useEffect, useRef, useState } from "react";
import { message, request } from "./data";
import { commitConfig, portableSnapshot, readConfigRevision, replaceSnapshot } from "./settings";
import { decryptSnapshot, encryptSnapshot } from "./syncCrypto";
import { applySyncKeys, fingerprintSnapshot, normalizeSnapshot, planSync } from "./syncPlan";
import type { Fingerprints, Snapshot } from "./syncPlan";

export const syncIntervals = [0, 1, 3, 6, 9, 12, 24] as const;
type SyncInterval = typeof syncIntervals[number];
export type AutoSyncSchedule = { pull: SyncInterval; push: SyncInterval };
type Checkpoint = { scope: string; values: Fingerprints };
type SyncStatus = { text: string; error?: boolean; time: number };
type SyncTimers = { repository: string; interval: SyncInterval; uploadDue: number };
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
    pull: stored && syncIntervals.includes(stored.pull) ? stored.pull : 1,
    push: stored && syncIntervals.includes(stored.push) ? stored.push : 0,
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

export async function recordSyncedSnapshot(path: string, repository: string, branch: string, snapshot: Snapshot) {
  const values = await fingerprintSnapshot(syncSnapshot(snapshot));
  await commitConfig({ [checkpointKey]: { scope: syncScope(path, repository, branch), values } }, []);
}

let cloudBusy = false;
export function beginCloudOperation() {
  if (cloudBusy) return;
  cloudBusy = true;
  return () => { cloudBusy = false; };
}

async function synchronize(pull: boolean, push: boolean, proxy: string, stillEnabled: () => boolean) {
  const repository = readSyncTarget().trim();
  if (!repository) return;
  const [token, password] = await Promise.all([
    request<string | null>("github_saved_token"),
    request<string | null>("sync_saved_passphrase"),
  ]);
  if (!token) return;
  if (!password) throw new Error("自动同步需要在本机记住加密口令");
  const endpoint = { repository, token, proxy };
  const { branch, snapshot } = await request<RemoteBackup>("github_read", endpoint);
  const remote = snapshot ? syncSnapshot(await decryptSnapshot(snapshot.content, password)) : {};
  const before = await readConfigRevision();
  const scope = syncScope(before.path, repository, branch);
  const checkpoint = readLocal<Checkpoint>(checkpointKey);
  const matching = checkpoint?.scope === scope ? checkpoint : undefined;
  if (!snapshot && matching) throw new Error("云端备份文件已找不到，请检查同步仓库");
  if (!snapshot && !push) return "仓库还没有加密备份";
  const local = syncSnapshot(before.values);
  const [localPrints, remotePrints] = await Promise.all([fingerprintSnapshot(local), fingerprintSnapshot(remote)]);
  const { pullKeys, pushKeys, conflicts, nextBase } = planSync(localPrints, remotePrints, matching?.values ?? {}, pull, push);
  const sameTarget = () => stillEnabled() && readSyncTarget().trim() === repository;
  if (!sameTarget()) return;
  if (pullKeys.length) {
    await replaceSnapshot(applySyncKeys(local, remote, pullKeys), before);
    if (pushKeys.length) {
      const pulledBase = { ...nextBase };
      for (const key of pushKeys) {
        const agreed = matching?.values[key];
        if (agreed === undefined) delete pulledBase[key];
        else pulledBase[key] = agreed;
      }
      await commitConfig({ [checkpointKey]: { scope, values: pulledBase } }, []);
    }
  }
  if (push && (pushKeys.length || !snapshot)) {
    if (!sameTarget()) return;
    const content = await encryptSnapshot(applySyncKeys(remote, local, pushKeys), password);
    const latest = await readConfigRevision();
    const latestPrints = await fingerprintSnapshot(syncSnapshot(latest.values));
    if (latest.path !== before.path || pushKeys.some((key) => latestPrints[key] !== localPrints[key])) {
      throw new Error("本机配置刚刚更新，将在下次自动同步时上传");
    }
    if (!sameTarget()) return;
    await request("github_write", { ...endpoint, branch, sha: snapshot?.sha, content });
  }
  if (!sameTarget()) return;
  await commitConfig({ [checkpointKey]: { scope, values: nextBase } }, []);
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

  async function run() {
    const options = current.current;
    const repository = readSyncTarget();
    if (!options.active || !repository || running.current || options.editing) return;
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
    running.current = true;
    setBusy(true);
    let result: SyncStatus | undefined;
    try {
      const text = await synchronize(pull, push, options.proxy, () => current.current.active
        && current.current.schedule === options.schedule && !current.current.editing);
      if (text) result = { text, time: Date.now() };
    } catch (error) {
      result = { text: message(error), error: true, time: Date.now() };
    } finally {
      const completed = Date.now();
      if (pull) deadlines.current.pull = options.schedule.pull ? completed + options.schedule.pull * hour : Infinity;
      if (push) {
        deadlines.current.push = options.schedule.push ? completed + options.schedule.push * hour : Infinity;
        saveUploadTimer();
      }
      if (result) {
        try { localStorage.setItem(statusKey, JSON.stringify(result)); } catch { /* Status can remain in memory. */ }
        setStatus(result);
      }
      running.current = false;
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
      if (current.current.schedule.pull) deadlines.current.pull = 0;
      void run();
    };
    window.addEventListener("focus", focus);
    window.addEventListener(syncConnectionChanged, refreshConnection);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", focus);
      window.removeEventListener(syncConnectionChanged, refreshConnection);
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
