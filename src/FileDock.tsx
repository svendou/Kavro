import { FileTools, type Tool } from "./FileTools";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft as BackDir, ArrowRight as NextDir, Bookmark, Search as FileSearch } from "lucide-react";
import { searchTerms, matchRank } from "./workspaceSearch";
import { TransferQueue, checkTransfer } from "./transferQueue";
import type { FormEvent, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Channel } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpDown, ArrowUpFromLine, Archive, ChevronRight, Eye, EyeOff, File, Pencil, FileCode2, FileText, FolderPlus, FolderOpen, Link2, Maximize2, Minimize2, Minus, RefreshCw, Unlink2, X } from "lucide-react";
import { bytes, hasDesktop, nativeDropPoint, isWindows, id, message, request } from "./data";
import type { Directory, Entry, Progress } from "./data";
import { isMac } from "./preferences";
import type { Preferences } from "./preferences";
import type { EditFile } from "./FileEditor";
import { ActionMenu, FolderIcon, Modal, RowSkeleton } from "./ui";
import { FilePermissions } from "./FilePermissions";
import { FileBrowser, type DroppedEntry, type LocalFile, type DirectoryState, type FileChange, type FileAction, type FileDrag } from "./FileBrowser";
import { childPath } from "./fileDockUtils";

const loadEditor = () => import("./FileEditor");
const FileEditor = lazy(() => loadEditor().then(({ FileEditor }) => ({ default: FileEditor })));

type Transfer = { session: string; localDir: string; remoteDir: string; name: string; upload: boolean; regular?: boolean; size?: number; file?: File };
type ConflictDecision = "overwrite" | "overwrite_all" | "skip" | "skip_all";
type TransferConflict = { server: string; name: string; directory: string; upload: boolean; folder: boolean; remaining: number; resolve: (decision: ConflictDecision) => void };
type TransferResult = { text: string; error?: boolean; path?: string };
type TransferOutcome = TransferResult & { at: number };
type TransferBatch = {
  server: string; states?: string[]; files: string[]; token?: string; name: string; upload: boolean; progress?: Progress; rate?: number; eta?: number;
  completed: number; total?: number; conflict?: TransferConflict; cancelling?: boolean;
  subDone?: string[]; subDoneCount?: number;
};
type TransferRecord = {
  id: string; server: string; name: string; upload: boolean; summary: string; at: number; error?: boolean; retry?: QueuedTransfer;
};
type QueuedTransfer = {
  id: string; key: string; server: string; name: string; upload: boolean; targets: Transfer[];
};

export type DockMode = "collapsed" | "split" | "full";

function useDirectory(active: boolean, id: string | null, followPath: string, timeout: number, startPath: string, refreshFiles: number): DirectoryState {
  const [query, setQuery] = useState({ id, path: "", revision: 0, manual: false });
  const [data, setData] = useState<{ id: string | null; path: string; dir: Directory }>();
  const [finished, setFinished] = useState<{ key: string; error?: string }>();
  const [refreshed, setRefreshed] = useState(false);
  const lastRefresh = useRef<number | undefined>(undefined);
  const activeId = useRef(id);
  activeId.current = id;
  useEffect(() => {
    if (!refreshed) return;
    const timer = window.setTimeout(() => setRefreshed(false), 2200);
    return () => window.clearTimeout(timer);
  }, [refreshed]);
  const path = (query.id === id ? query.path : "") || startPath;
  const loadKey = JSON.stringify([id, path, query.revision, timeout, refreshFiles]);
  const pending = active && hasDesktop && finished?.key !== loadKey;
  const error = finished?.key === loadKey ? finished.error : undefined;
  useEffect(() => {
    if (!active || !hasDesktop) return;
    let current = true;
    setRefreshed(false);
    const manual = query.id === id && query.manual && query.revision !== lastRefresh.current;
    void request<Directory>("list_files", { id, path, timeout }).then((dir) => {
      if (!current) return;
      setData({ id, path, dir });
      setFinished({ key: loadKey });
      if (manual) {
        lastRefresh.current = query.revision;
        setRefreshed(true);
      }
    }).catch((err) => {
      if (current) setFinished({ key: loadKey, error: message(err) });
    });
    return () => { current = false; };
  }, [id, active, path, query.id, query.manual, query.revision, timeout, loadKey]);
  useEffect(() => {
    if (id && followPath) setQuery((query) => query.id === id && query.path === followPath
      ? query : { id, path: followPath, revision: query.revision + 1, manual: false });
  }, [id, followPath]);
  const dir = data?.id === id ? data?.dir : undefined;
  return {
    data: dir,
    pending: active && pending,
    navigating: pending && (data?.id !== id || data?.path !== path),
    refreshed: active && !pending && refreshed,
    error: active ? error : undefined,
    navigate: (path) => setQuery((query) => ({ id, path, revision: query.revision + 1, manual: false })),
    refresh: (manual = false) => {
      if (activeId.current !== id) return;
      setQuery((query) => ({ id, path: (manual && error && dir?.path) || (query.id === id ? query.path : path),
        revision: query.revision + 1, manual }));
    },
  };
}

function TransferStatus({ batch, showProgress }: { batch: TransferBatch; showProgress: boolean }) {
  const completed = batch.completed + (batch.progress?.completedFiles ?? 0);
  const total = Math.max(batch.total ?? 0, completed);
  const percent = total > 1 ? Math.floor(100 * completed / total)
    : batch.progress?.total ? Math.min(99, Math.floor(100 * batch.progress.copied / batch.progress.total)) : 0;
  return <>
    <span className="mono">{batch.cancelling ? "正在取消…" : batch.conflict ? "等待确认"
      : batch.total === undefined ? batch.name + " · 已传 " + completed + " 个文件" : "已传 " + completed + " / " + total + " 个文件"}</span>
    {batch.rate !== undefined && <span className="mono">{bytes(batch.rate)}/s</span>}
    {showProgress && !batch.conflict && <progress aria-label={batch.server + " 传输进度"} max={100}
      value={batch.total === undefined ? undefined : percent} />}
  </>;
}

export function FileDock({ online, mode, setMode, session, serverId, serverName, cwd, options, refreshFiles, dark, onTransferActivity, queueTarget }: {
  online: Record<string, boolean>; mode: DockMode; setMode: (mode: DockMode) => void; session: string | null; serverId?: string; serverName?: string; cwd?: string;
  onTransferActivity: (serverId: string, active: boolean) => void;
  options: Preferences["sftp"]; refreshFiles: number; dark: boolean; queueTarget?: HTMLElement | null;
}) {
  const [follow, setFollow] = useState(options.follow);
  useEffect(() => setFollow(options.follow), [options.follow]);
  const [edit, setEdit] = useState<EditFile>();
  const [permission, setPermission] = useState<{ id: string | null; directory: string; name: string }>();
  const moveBusy = useRef(false);
  const [moving, setMoving] = useState(false);
  const editRequest = useRef(0);
  const [changing, setChanging] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ deleted: number; processed: number }>();
  const [actionError, setActionError] = useState("");
  const [manage, setManage] = useState<{ session: string | null; serverId?: string; directory: string; action: FileChange["action"]; entries: Entry[] }>();
  const [batches, setBatches] = useState(new Map<string, TransferBatch>());
  const [queued, setQueued] = useState<QueuedTransfer[]>([]);
  const [clearing, setClearing] = useState<{ key: string; ids: string[] }>();
  const positions = useMemo(() => {
    const indexes = new Map<string, number>();
    const totals = new Map<string, number>();
    for (const item of queued) {
      const rank = (totals.get(item.key) ?? 0) + 1;
      totals.set(item.key, rank);
      indexes.set(item.id, rank);
    }
    return { indexes, totals };
  }, [queued]);
  const [ratesOpen, setRatesOpen] = useState(false);
  const [flow, setFlow] = useState({ paused: false, limit: 0 });
  const [adjusting, setAdjusting] = useState(false);
  async function configureFlow(paused: boolean, limit: number) {
    setAdjusting(true);
    try {
      await request("configure_flow", { paused, limit });
      setFlow({ paused, limit });
    } catch (error) { setResult({ text: message(error), error: true }); }
    finally { setAdjusting(false); }
  }
  const [scheduler] = useState(() => new TransferQueue<QueuedTransfer>());
  const live = useRef(online);
  live.current = online;
  const [history, setHistory] = useState<TransferRecord[]>([]);
  const [popoverOpen, setPopoverOpen] = useState(false);
  useEffect(() => { if (!popoverOpen) setClearing(undefined); }, [popoverOpen]);
  const [popoverTab, setPopoverTab] = useState<"active" | "completed">("active");
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [allServers, setAllServers] = useState(false);
  const [selectedConflict, setSelectedConflict] = useState<string>();
  const running = useRef(new Map<string, { cancelled: boolean; token?: string; conflict?: TransferConflict }>());
  const transferKey = serverId ?? session;
  const currentBatch = transferKey ? batches.get(transferKey) : undefined;
  const firstConflictKey = Array.from(batches.entries()).find(([, batch]) => Boolean(batch.conflict))?.[0];
  const conflictKey = (selectedConflict && batches.get(selectedConflict)?.conflict ? selectedConflict : undefined) ?? firstConflictKey;
  const conflict = conflictKey ? batches.get(conflictKey)?.conflict : undefined;
  const readingClipboard = useRef(false);
  const clipboardTarget = useRef<{ session: string; remoteDir: string } | undefined>(undefined);
  const activeSession = useRef(session);
  activeSession.current = session;
  const pickerBusy = useRef(false);
  const [picking, setPicking] = useState(false);
  const [lastFileFeedback, setFileFeedback] = useState<TransferOutcome & { serverKey: string | null }>();
  const fileFeedback = lastFileFeedback && (lastFileFeedback.serverKey === transferKey || allServers || mode === "collapsed")
    ? lastFileFeedback : undefined;
  const [outcomes, setOutcomes] = useState(new Map<string, TransferOutcome>());
  function setResult(result: TransferResult) { setFileFeedback({ ...result, at: Date.now(), serverKey: transferKey }); }
  const local = useDirectory(mode !== "collapsed", null, "", options.timeout, options.localPath, refreshFiles);
  useEffect(() => {
    function openSelected(event: Event) {
      const { pane, path } = (event as CustomEvent).detail;
      if (session && pane === session && typeof path === "string" && path.startsWith("/")) {
        setFollow(false);
        remote.navigate(path);
      }
    }
    window.addEventListener("kavro-directory", openSelected);
    return () => window.removeEventListener("kavro-directory", openSelected);
  });
  const remote = useDirectory(mode !== "collapsed" && Boolean(session), session, follow ? cwd ?? "" : "", options.timeout, "", refreshFiles);
  useEffect(() => {
    if (!popoverOpen) return;
    function onDown(event: globalThis.PointerEvent) {
      const target = event.target as Node;
      if (!popoverRef.current?.contains(target) && !triggerRef.current?.contains(target)) setPopoverOpen(false);
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setPopoverOpen(false);
    }
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [popoverOpen]);
  function updateBatch(key: string, update: (current: TransferBatch) => TransferBatch) {
    setBatches((previous) => {
      const current = previous.get(key);
      return current ? new Map(previous).set(key, update(current)) : previous;
    });
  }
  function operate(targets: Transfer[], key = transferKey, server = serverName ?? "远端服务器") {
    if (!key || !targets.length) return;
    const name = targets.length > 1 ? `${targets[0].name} 等 ${targets.length} 项` : targets[0].name;
    void scheduler.submit({ id: id(), key, server, name, upload: targets[0].upload, targets },
      runBatch, setQueued, () => onTransferActivity(key, false), (job, error) => {
        setOutcomes(previous => new Map(previous).set(job.key, {
          at: Date.now(), text: job.server + " · " + message(error), error: true,
        }));
      });
  }
  async function runBatch(job: QueuedTransfer) {
    const { key, server, targets } = job;
    const statuses = targets.map((): string => "等待");
    const failures = new Map<number, string>();
    let frame: number | undefined;
    const setStateAt = (index: number, status: string) => {
      statuses[index] = status;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const states = statuses.slice();
        updateBatch(key, batch => ({ ...batch, states }));
      });
    };
    type FailedChild = Pick<Transfer,"name"|"localDir"|"remoteDir"> & {error:string};
    type Report = [number,FailedChild[]];
    const children = new Map<number,FailedChild[]>();
    const record = (reason?: string) => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      const rows = targets.flatMap((item, i): TransferRecord | TransferRecord[] => {
        const nested = children.get(i);
        if (nested?.length) return nested.map(({error,...target}) => ({
          id:id(),server,name:target.name,upload:item.upload,at:Date.now(),error:true,summary:error,
          retry:{...job,name:target.name,targets:[{...item,...target}]}
        }));
        const status = statuses[i];
        const unfinished = status !== "已完成" && status !== "已跳过";
        const failure = failures.get(i) ?? (unfinished && !task.cancelled ? reason : undefined);
        const error = !!failure && failure !== "传输已取消";
        return { id: id(), server, name: item.name, upload: item.upload, at: Date.now(), error,
          summary: error ? failure! : unfinished && task.cancelled ? "已取消" : status,
          retry: error ? { ...job, name: item.name, targets: [item] } : undefined };
      });
      setHistory(prev => {
        let completed = 0;
        return [...rows, ...prev].filter(row => row.retry || ++completed <= 500);
      });
    };
    let pending = targets;
    const task: { cancelled: boolean; token?: string; conflict?: TransferConflict } = { cancelled: false };
    running.current.set(key, task);
    onTransferActivity(key, true);
    const countToken = id();
    task.token = countToken;
    setBatches((previous) => new Map(previous).set(key, {
      server, files: targets.map(({ name }) => name), name: "准备传输…", upload: targets[0].upload, token: countToken, completed: 0,
    }));
    let attempted = false;
    let transferredFiles = 0;
    let currentFiles = 0;
    let progressTimer: number | undefined;
    let skipped = 0;
    const total = targets.every(t => t.file || t.regular) ? targets.length : undefined;
    setOutcomes((previous) => { const next = new Map(previous); next.delete(key); return next; });
    const { upload, session, localDir, remoteDir } = targets[0];
    const check = () => checkTransfer(task.cancelled, live.current[session]);
    try {
      check();
      updateBatch(key, (batch) => ({ ...batch, total }));

      if (upload && targets.length > 1 && targets.every(t => !t.file &&
          t.localDir === localDir && t.remoteDir === remoteDir && t.session === session && t.upload)
          && new Set(targets.map(t => t.name)).size === targets.length) {
        const failed: Transfer[] = [];
        {
          check();
          const group = targets;
          const token = id();
          task.token = token;
          attempted = true;
          const progress = new Channel<Progress>();
          const started = performance.now();
          const size = group.reduce((sum, item) => sum + (item.size ?? NaN), 0);
          let last = started;
          const base = transferredFiles;
          progress.onmessage = value => {
            if (performance.now() - last < 120) return;
            last = performance.now();
            const rate = value.transferredBytes * 1000 / Math.max(last - started, 1);
            const eta = rate && size > value.transferredBytes ? Math.ceil((size - value.transferredBytes) / rate) : undefined;
            updateBatch(key, batch => ({ ...batch, rate, eta, completed: base + value.completedFiles }));
          };
          updateBatch(key, batch => ({ ...batch, token, name: group[0].name }));
          const states = new Channel<[number, string]>();
          states.onmessage = ([i, status]) => setStateAt(i, status);
          const errors = await request<(string | null)[]>("upload_batch", {
            id: session, localDir, remoteDir, names: group.map(t => t.name), token, progress, states,
          }).finally(() => { states.onmessage = () => undefined; progress.onmessage = () => undefined; });
          group.forEach((item, i) => {
            if (errors[i] === null) { transferredFiles++; statuses[i] = "已完成"; }
            else {
              const reason = errors[i];
              if (reason === "KAVRO_TARGET_EXISTS" || reason === "KAVRO_DIRECTORY") failed.push(item);
              else { failures.set(i, reason || "上传失败"); statuses[i] = "失败"; }
            }
          });
          pending = failed;
          const completed = transferredFiles;
          updateBatch(key, batch => ({ ...batch, completed, eta: undefined, rate: undefined }));
          check();
        }
      }
      let conflictPolicy: "overwrite_all" | "skip_all" | undefined;
      for (let pendingIdx = 0; pendingIdx < pending.length; pendingIdx++) {
        const entry = pending[pendingIdx];
        const { file, ...target } = entry;
        const index = targets.indexOf(entry);
        setStateAt(index, "传输中");
        currentFiles = 0;
        async function send(overwrite: boolean) {
          check();
          const token = id();
          task.token = token;
          updateBatch(key, (batch) => ({ ...batch, token, name: target.name, progress: undefined, rate: undefined, conflict: undefined }));
          const progress = new Channel<Progress>();
          let latest: Progress | undefined;
          let doneBuffer: string[] = [];
          let lastSample = { time: performance.now(), copied: 0 };
          const flushSubProgress = () => {
            const snap = latest;
            const newlyDone = doneBuffer;
            doneBuffer = [];
            if (!snap && !newlyDone.length) return;
            const time = performance.now();
            const rate = snap
              ? Math.max(0, (snap.transferredBytes - lastSample.copied) * 1000 / Math.max(time - lastSample.time, 1))
              : undefined;
            if (snap) lastSample = { time, copied: snap.transferredBytes };
            updateBatch(key, (batch) => {
              if (batch.token !== token) return batch;
              const prevList = batch.subDone ?? [];
              const mergedDone = newlyDone.length
                ? [...newlyDone.slice().reverse(), ...prevList].slice(0, 120)
                : prevList;
              const nextCount = (batch.subDoneCount ?? 0) + newlyDone.length;
              return {
                ...batch,
                progress: snap ?? batch.progress,
                rate: rate ?? batch.rate,
                subDone: mergedDone,
                subDoneCount: nextCount,
              };
            });
          };
          progress.onmessage = (value) => {
            currentFiles = Math.max(currentFiles, value.completedFiles);
            if (value.recentDone?.length) doneBuffer.push(...value.recentDone);
            latest = value;
            if (progressTimer !== undefined) return;
            progressTimer = window.setTimeout(() => {
              progressTimer = undefined;
              flushSubProgress();
            }, 150);
          };
          const args = { ...target, id: target.session, overwrite, progress, token };
          try {
            if (!file) {
              attempted = true;
              return await request<Report>("transfer_file", args);
            }
            const staged = await request<string>("start_dropped_file", { name: target.name });
            try {
              for (let offset = 0; offset < file.size; offset += 262144) {
                check();
                const chunk = new Uint8Array(await file.slice(offset, offset + 262144).arrayBuffer());
                await request("append_dropped_file", { token: staged, chunk: Array.from(chunk) });
              }
              check();
              attempted = true;
              return await request<Report>("transfer_file", { ...args, staged });
            } finally {
              await request("discard_dropped_file", { token: staged }).catch(() => undefined);
            }
          } finally {
            progress.onmessage = () => undefined;
            window.clearTimeout(progressTimer);
            progressTimer = undefined;
            flushSubProgress();
          }
        }
        try {
        let report: Report;
        try {
          report = await send(conflictPolicy === "overwrite_all");
        } catch (error) {
          const failure = message(error);
          const folder = failure === "KAVRO_DIRECTORY_EXISTS";
          if (!folder && failure !== "KAVRO_TARGET_EXISTS") throw error;
          check();
          task.token = undefined;
          let decision: ConflictDecision;
          if (conflictPolicy === "skip_all") {
            decision = "skip";
          } else if (conflictPolicy === "overwrite_all") {
            decision = "overwrite";
          } else {
            setStateAt(index, "等待确认");
            const remaining = pending.length - pendingIdx;
            decision = await new Promise<ConflictDecision>((resolve) => {
              const conflict: TransferConflict = {
                server,
                name: target.name,
                directory: target.upload ? target.remoteDir : target.localDir,
                upload: target.upload,
                folder,
                remaining,
                resolve,
              };
              task.conflict = conflict;
              updateBatch(key, (batch) => ({ ...batch, token: undefined, conflict, progress: undefined, rate: undefined }));
            });
          }
          task.conflict = undefined;
          check();
          if (decision === "skip_all") conflictPolicy = "skip_all";
          if (decision === "overwrite_all") conflictPolicy = "overwrite_all";
          if (decision === "skip" || decision === "skip_all") {
            skipped++;
            setStateAt(index, "已跳过");
            continue;
          }
          setStateAt(index, "传输中");
          report = await send(true);
        }
        const [fileCount,failed] = report;
        if (failed.length) {
          children.set(index,failed);
          failures.set(index,failed[0].error);
        }
        setStateAt(index, failed.length ? "失败" : "已完成");
        transferredFiles += fileCount;
        updateBatch(key, (batch) => ({ ...batch, completed: transferredFiles, total, progress: undefined, rate: undefined, conflict: undefined }));
        } catch (error) {
          check();
          failures.set(index, message(error));
          setStateAt(index, "失败");
          updateBatch(key, batch => ({ ...batch, conflict: undefined, progress: undefined, rate: undefined }));
        }
      }
      if (failures.size) throw new Error(failures.size + " 项失败，请查看已完成列表");
      const success = (upload ? "已上传 " : "已下载 ") + transferredFiles + " 个文件";
      const omissions = skipped ? "已跳过 " + skipped + " 项" : "";
      const outcome = { at: Date.now(), text: [server, success, omissions].filter(Boolean).join(" · "), path: upload ? remoteDir : localDir };
      setOutcomes((previous) => new Map(previous).set(key, outcome));
      record();
    } catch (error) {
      const partial = transferredFiles + currentFiles;
      const reason = message(error);
      const outcome = { at: Date.now(), text: server + " · " + (partial ? "已传 " + partial + " 个文件 · " : "") + reason, error: true };
      setOutcomes((previous) => new Map(previous).set(key, outcome));
      record(reason);
    } finally {
      running.current.delete(key);
      setBatches((previous) => {
        const next = new Map(previous);
        next.delete(key);
        return next;
      });
      setSelectedConflict((current) => current === key ? undefined : current);
      if (attempted) (upload ? remote : local).refresh();
    }
  }
  function removeQueued(itemId: string) {
    setQueued(scheduler.remove(itemId));
  }
  function finishConflict(decision: ConflictDecision) {
    conflict?.resolve(decision);
    if (conflictKey) updateBatch(conflictKey, (batch) => ({ ...batch, conflict: undefined }));
    setSelectedConflict(undefined);
  }
  function uploadDropped(items: DroppedEntry[], remoteDir: string) {
    if (!session || !remote.data || remote.pending) return;
    void operate(items.map((item) => ({
      ...item, session, remoteDir, localDir: "localDir" in item ? item.localDir : "", upload: true,
    })));
  }
  async function pasteFiles() {
    const target = clipboardTarget.current;
    if (!target || readingClipboard.current) return;
    readingClipboard.current = true;
    try {
      const items = await request<LocalFile[]>("read_clipboard_files");
      const current = clipboardTarget.current;
      if (current?.session !== target.session || current.remoteDir !== target.remoteDir) return;
      if (!items.length) {
        setResult({ text: "剪贴板没有文件或文件夹", error: true });
        return;
      }
      void operate(items.map((item) => ({ ...item, ...target, upload: true })));
    } catch (error) {
      setResult({ text: message(error), error: true });
    } finally {
      readingClipboard.current = false;
    }
  }
  async function pickDirectory(title: string) {
    if (pickerBusy.current) return;
    pickerBusy.current = true;
    setPicking(true);
    try {
      const initialDirectory = local.data?.path;
      return await request<string | null>("pick_local_path", {
        directory: true, initialDirectory: initialDirectory === "此电脑" ? undefined : initialDirectory, title,
      });
    } catch (error) {
      setResult({ text: message(error), error: true });
    } finally {
      pickerBusy.current = false;
      setPicking(false);
    }
  }
  async function browseLocal() {
    const path = await pickDirectory("浏览本地文件夹");
    if (path) local.navigate(path);
  }
  async function download(entries: Entry[]) {
    const remoteDir = remote.data?.path;
    if (!session || !remoteDir || remote.pending || !entries.length) return;
    const localDir = await pickDirectory("选择下载目录");
    if (!localDir || activeSession.current !== session) return;
    void operate(entries.map(({ name, dir, bytes }) => ({ session, localDir, remoteDir, name, regular: !dir, size: bytes ?? undefined, upload: false })));
  }
  function transfer(entries: Entry[], upload: boolean, destination?: string) {
    if (!session || local.pending || remote.pending) return;
    const localDir = upload ? local.data?.path : destination;
    const remoteDir = upload ? destination ?? remote.data?.path : remote.data?.path;
    if (!localDir || !remoteDir || localDir === "此电脑") return;
    void operate(entries.map(({ name, dir, bytes }) => ({ session, localDir, remoteDir, name, regular: !dir, size: bytes ?? undefined, upload })));
  }
  async function moveEntries(names: string[], directory: string, destination: string, isRemote: boolean) {
    if (moveBusy.current || (transferKey && running.current.has(transferKey)) || !names.length) return;
    moveBusy.current = true;
    setMoving(true);
    let completed = 0;
    try {
      for (const name of names) {
        await request("move_file", { id: isRemote ? session : null, directory, destination, name });
        completed++;
      }
      setResult({ text: "已移动 " + completed + " 项", path: destination });
    } catch (error) {
      setResult({ text: (completed ? "已移动 " + completed + " 项 · " : "") + message(error), error: true });
    } finally {
      (isRemote ? remote : local).refresh();
      moveBusy.current = false;
      setMoving(false);
    }
  }
  function transferDrop(drag: FileDrag, destination: string, upload: boolean, move: boolean) {
    const source = (upload ? local : remote).data;
    if (!source || source.path !== drag.source || drag.session !== session) return;
    const names = new Set(drag.names);
    const entries = source.entries.filter((entry) => names.has(entry.name));
    if (move) void moveEntries(entries.map(({ name }) => name), source.path, destination, !upload);
    else transfer(entries, upload, destination);
  }
  function openAction(isRemote: boolean, action: FileChange["action"] | "edit" | "permissions", entries: Entry[] = []) {
    const entry = entries[0];
    if (isRemote && transferKey && running.current.has(transferKey)) return;
    const target = isRemote ? remote : local;
    const directory = target.data?.path;
    if (target.pending || !directory || directory === "此电脑" || (isRemote && (!session || operationBusy))) return;
    setActionError("");
    if (action === "edit") {
      if (!session || !entry) return;
      const id = session;
      const revision = ++editRequest.current;
      void Promise.all([request<string>("read_remote_text", { id, directory, name: entry.name }), loadEditor()])
        .then(([previous]) => {
        if (editRequest.current === revision) setEdit({ session: id, directory, name: entry.name, previous });
      }).catch((error) => {
        if (editRequest.current === revision) setResult({ text: message(error), error: true });
      });
    } else if (action === "permissions") {
      if (entry) setPermission({ id: isRemote ? session : null, directory, name: entry.name });
    } else setManage({ session: isRemote ? session : null, serverId: isRemote ? serverId : undefined, directory, action, entries });
  }
  async function finishChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manage || changing) return;
    const next = String(new FormData(event.currentTarget).get("name") ?? "");
    const entry = manage.entries[0];
    if (manage.action === "rename" && entry?.name === next) { setManage(undefined); return; }
    setChanging(true);
    setDeleteProgress(undefined);
    setActionError("");
    const target = { id: manage.session, directory: manage.directory };
    const directory = manage.session ? remote : local;
    try {
      if (manage.action === "delete") {
        const progress = new Channel<{ deleted: number; processed: number }>();
        progress.onmessage = setDeleteProgress;
        if (manage.serverId) onTransferActivity(manage.serverId, true);
        const failures = await request<(string | null)[]>("delete_files", {
          ...target, progress, items: manage.entries.map(({ name, dir }) => ({ name, recursive: dir })),
        }).finally(() => {
          progress.onmessage = () => undefined;
          if (manage.serverId) onTransferActivity(manage.serverId, false);
        });
        directory.refresh();
        const failed = manage.entries.filter((_, index) => failures[index]);
        if (failed.length) {
          const details = manage.entries.flatMap(({ name }, index) => failures[index] ? [name + " · " + failures[index]] : []);
          setManage({ ...manage, entries: failed });
          setActionError(details.join("\n"));
          return;
        }
        setResult({ text: "已删除 " + manage.entries.length + " 项" });
      } else {
        await request("change_file", { ...target, change: { action: manage.action, name: entry?.name ?? next, next } });
        directory.refresh();
        setResult({ text: "文件操作已完成" });
      }
      setManage(undefined);
    } catch (error) {
      setActionError(message(error));
    } finally {
      setChanging(false);
      setDeleteProgress(undefined);
    }
  }
  function cancelBatch(key: string) {
    const task = running.current.get(key);
    if (!task) return;
    task.cancelled = true;
    updateBatch(key, (batch) => ({ ...batch, cancelling: true, conflict: undefined }));
    task.conflict?.resolve("skip");
    if (selectedConflict === key) setSelectedConflict(undefined);
    if (task.token) void request("cancel_transfer", { token: task.token }).catch(() => undefined);
  }
  const backgroundCount = batches.size - Number(Boolean(currentBatch));
  const visibleBatches = [...batches].filter(([key]) => allServers || key === transferKey);
  const single = visibleBatches.length === 1 ? visibleBatches[0] : undefined;
  const visibleOutcomes = [...outcomes].filter(([key]) => allServers || key === transferKey);
  const transferOutcome = visibleOutcomes.at(-1)?.[1];
  const recent = fileFeedback && (!transferOutcome || fileFeedback.at >= transferOutcome.at) ? fileFeedback : transferOutcome;
  const total = visibleBatches.some(([, b]) => b.total === undefined) ? 0 : visibleBatches.reduce((sum, [, batch]) => sum + (batch.total ?? 0), 0);
  const transferred = visibleBatches.reduce((sum, [, batch]) => sum + batch.completed + (batch.progress?.completedFiles ?? 0), 0);
  const transferBlocked = Boolean(picking || moving || changing || permission || manage);
  const operationBusy = Boolean(currentBatch || transferBlocked);
  const remoteLocked = transferBlocked || !session || !remote.data || remote.pending;
  const localLocked = remoteLocked || !local.data || local.pending || local.data.path === "此电脑";
  clipboardTarget.current = mode !== "collapsed" && !remoteLocked && session && remote.data
    ? { session, remoteDir: remote.data.path } : undefined;
  const queue = <div className="file-queue">
    <button type="button" className="text-action" aria-expanded={queueOpen} aria-controls={queueOpen ? "sftp-transfer-details" : undefined}
      onClick={() => setQueueOpen(!queueOpen)}><ChevronRight size={14} />传输队列{batches.size > 0 && " · " + batches.size}</button>
    <div className="file-queue-summary">
      {single && !queueOpen ? <>
        <span className="file-queue-server" title={single[1].server}>{single[1].server}</span>
        <TransferStatus batch={single[1]} showProgress={true} />
        {single[1].conflict && <button type="button" className="pill" onClick={() => setSelectedConflict(single[0])}>处理冲突</button>}
      </> : <span className={recent?.error && !visibleBatches.length ? "inline-error" : undefined} role="status">
        {visibleBatches.length ? visibleBatches.length + " 台服务器传输中"
          : backgroundCount ? "其他 " + backgroundCount + " 台服务器传输中" : recent?.text ?? "无活动传输"}
      </span>}
      {!queueOpen && visibleBatches.length > 1 && <progress aria-label="进行中任务的传输进度"
        max={Math.max(1, total, transferred)} value={total > 0 ? transferred : undefined} />}
    </div>
    {queueOpen && <div id="sftp-transfer-details" className="file-queue-details">
      <div className="file-queue-scope">
        <button className="pill" type="button" aria-pressed={!allServers} onClick={() => setAllServers(false)}>当前服务器</button>
        <button className="pill" type="button" aria-pressed={allServers} onClick={() => setAllServers(true)}>全部服务器 ({batches.size})</button>
      </div>
      {visibleBatches.map(([key, batch]) => <details key={key} className="file-queue-task" open={visibleBatches.length === 1 || undefined}>
        <summary>{batch.server} · {batch.name}</summary>
        <div className="file-queue-summary">
          <TransferStatus batch={batch} showProgress={true} />
          {batch.conflict && <button type="button" className="pill" onClick={() => setSelectedConflict(key)}>处理冲突</button>}
          <button type="button" className="icon" aria-label={"取消传输 · " + batch.server} title="取消传输"
            disabled={batch.cancelling} onClick={() => cancelBatch(key)}><X size={14} /></button>
        </div>
        <ul className="file-queue-items">{batch.files.map((name, index) => <li key={index} title={name}>{name}</li>)}</ul>
      </details>)}
      {visibleOutcomes.map(([key, item]) => <p role="status" className={item.error ? "inline-error" : undefined} title={item.path} key={key}>{item.text}</p>)}
      {fileFeedback && <p role="status" className={fileFeedback.error ? "inline-error" : undefined} title={fileFeedback.path}>{fileFeedback.text}</p>}
      {!visibleBatches.length && !visibleOutcomes.length && !fileFeedback && <p>暂无传输任务</p>}
    </div>}
  </div>;
  return <section className={"island file-dock " + mode} aria-label="SFTP 文件管理">
    {mode !== "collapsed" && <>
      <div className={"file-sides " + options.layout}>
        {options.layout !== "remote" && <FileBrowser peer={remote.data} remote={false} session={session} enabled dir={local} busy={localLocked} operationBusy={operationBusy}
          browse={hasDesktop && !picking ? () => void browseLocal() : undefined} columns={options.localColumns} hiddenFiles={options.hidden} openFile={options.openFile} transfer={(entries) => transfer(entries, true)} transferDrop={(drag, destination, move) => transferDrop(drag, destination, true, move)}
          manage={(action, entries) => openAction(false, action, entries)} />}
        <FileBrowser peer={options.layout === "remote" ? undefined : local.data} remote bookmarkHost={serverId} serverName={session ? serverName : undefined} session={session}
          dropFiles={!remoteLocked ? uploadDropped : undefined} pasteFiles={!remoteLocked ? () => void pasteFiles() : undefined} enabled={Boolean(session)} dir={remote} busy={remoteLocked} operationBusy={operationBusy} columns={options.remoteColumns} hiddenFiles={options.hidden} openFile={options.openFile} transfer={(entries) => void download(entries)} transferDrop={(drag, destination, move) => transferDrop(drag, destination, false, move)}
          manage={(action, entries) => openAction(true, action, entries)} manual={() => setFollow(false)} actions={<div className="panel-actions file-actions">
          <button type="button" className={"icon file-follow" + (follow ? " selected" : "")} title="跟随终端目录" aria-label="跟随终端目录" aria-pressed={follow} onClick={() => setFollow((value) => !value)}>{follow ? <Link2 size={15} /> : <Unlink2 size={15} />}</button>
          <button type="button" className="icon" title="收起文件面板" aria-label="收起文件面板" onClick={() => setMode("collapsed")}><Minus size={16} /></button>
          <button type="button" className="icon" title={mode === "full" ? "还原文件面板" : "放大文件面板"} aria-label={mode === "full" ? "还原文件面板" : "放大文件面板"} onClick={() => setMode(mode === "full" ? "split" : "full")}>
            {mode === "full" ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>} />
      </div>
      {queue}
    </>}
    {conflict && <Modal title={conflict.folder ? "文件夹冲突" : "文件冲突"} dismiss={() => finishConflict("skip")}>
      <div className="dialog-content file-conflict">
        <p>{conflict.server} · {conflict.upload ? "远端" : "本地"}目录中已存在「{conflict.name}」。{conflict.folder ? "合并将覆盖目标中的同名文件，并保留其他文件。" : "是否覆盖现有文件？"}</p>
        <code>{conflict.directory}</code>
      </div>
      <footer className="dialog-actions">
        {conflict.remaining > 1 && <button type="button" className="pill" onClick={() => finishConflict("skip_all")}>全部跳过</button>}
        <button type="button" className="pill" onClick={() => finishConflict("skip")}>跳过</button>
        <button type="button" className="pill primary" onClick={() => finishConflict("overwrite")}>{conflict.folder ? "合并此项" : "覆盖此项"}</button>
        {conflict.remaining > 1 && <button type="button" className="pill danger" onClick={() => finishConflict("overwrite_all")}>{conflict.folder ? "全部合并" : "全部覆盖"}</button>}
      </footer>
    </Modal>}
    {permission && <FilePermissions target={permission} close={() => setPermission(undefined)} saved={() => {
      setResult({ text: "权限已更新" });
      setPermission(undefined);
    }} />}
    {manage && <Modal title={manage.action === "create" ? "新建文件夹" : manage.action === "createFile" ? "新建文件"
      : manage.action === "rename" ? "重命名" : "请确认是否删除"}
      dismiss={() => { if (!changing) setManage(undefined); }}>
      <form onSubmit={finishChange}>
        <div className="dialog-content">
          {manage.action === "delete"
            ? <p>确定要删除所选择的 {manage.entries.length} 个项目吗？</p>
            : <label className="file-name-input">名称<input name="name" defaultValue={manage.entries[0]?.name} required autoFocus /></label>}
          {changing && deleteProgress && <p role="status" className="muted">
            已删除 {deleteProgress.deleted} / {manage.entries.length} 项
            {deleteProgress.processed > deleteProgress.deleted && " · 失败 " + (deleteProgress.processed - deleteProgress.deleted) + " 项"}
          </p>}
          {actionError && <p className="inline-error" role="alert">{actionError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="pill" disabled={changing} onClick={() => setManage(undefined)}>取消</button>
          <button className={manage.action === "delete" ? "pill danger" : "pill primary"} disabled={changing}>{changing ? "正在处理…" : "确定"}</button>
        </footer>
      </form>
    </Modal>}
    {edit && <Suspense fallback={<p className="muted" role="status">正在加载编辑器…</p>}><FileEditor key={JSON.stringify([edit.session, edit.directory, edit.name])} file={edit} dark={dark} dismiss={() => setEdit(undefined)} saved={() => {
      remote.refresh();
      setResult({ text: "已保存 " + edit.name });
    }} /></Suspense>}
    {queueTarget && createPortal((() => {
      const doneStates = new Set(["已完成", "已跳过", "失败"]);
      const activeEntries = Array.from(batches.entries());
      const activeTotal = activeEntries.reduce((n, [, b]) => {
        const pendingTop = b.files.filter((_, i) => !doneStates.has(b.states?.[i] ?? "")).length;
        const dirRemaining = b.progress?.totalFiles
          ? Math.max(1, b.progress.totalFiles - (b.progress.completedFiles ?? 0))
          : 0;
        return n + (dirRemaining > 0 && pendingTop === 1 ? dirRemaining : pendingTop);
      }, 0) + queued.reduce((n, j) => n + j.targets.length, 0);
      const liveDoneItems = activeEntries.flatMap(([key, b]) => {
        const subItems = (b.subDone ?? []).map((rel, idx) => ({
          id: key + ":sub:" + idx + ":" + rel,
          name: rel,
          state: "已完成",
          server: b.server,
          upload: b.upload,
        }));
        const topItems = b.files
          .map((name, i) => ({ name, state: b.states?.[i] ?? "等待", index: i }))
          .filter((entry) => doneStates.has(entry.state))
          .reverse()
          .map((entry) => ({
            id: key + ":" + entry.index,
            name: entry.name,
            state: entry.state,
            server: b.server,
            upload: b.upload,
          }));
        return [...subItems, ...topItems];
      });
      const liveDoneCount = activeEntries.reduce((n, [, b]) => {
        const topDone = b.files.filter((_, i) => doneStates.has(b.states?.[i] ?? "")).length;
        const subDone = Math.max(b.subDoneCount ?? 0, b.progress?.completedFiles ?? 0);
        return n + topDone + (b.files.length === 1 && !doneStates.has(b.states?.[0] ?? "") ? subDone : (b.subDoneCount ?? 0));
      }, 0);
      const completedTotal = liveDoneCount + history.length;
      const totalRate = activeEntries.reduce((sum, [, batch]) => sum + (batch.rate ?? 0), 0);
      const formatTime = (ts: number) => new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
      return <div className="transfer-center">
        <button ref={triggerRef} type="button"
          className={"transfer-trigger glass-control" + (activeTotal ? " active" : "") + (popoverOpen ? " open" : "")}
          aria-expanded={popoverOpen} aria-haspopup="dialog" aria-label="全局传输队列"
          title={activeTotal ? `${activeTotal} 个传输任务进行中或排队中` : "传输任务中心"}
          onClick={() => setPopoverOpen((open) => !open)}>
          {activeTotal ? <>
            <span className="transfer-ring" aria-hidden="true" />
            <span className="transfer-count mono">{activeTotal}</span>
            {!flow.paused && totalRate > 0 && <span className="transfer-rate mono">{bytes(totalRate)}/s</span>}
          </> : <ArrowUpDown size={15} />}
        </button>
        {popoverOpen && <div ref={popoverRef} className="transfer-popover" role="dialog" aria-label="全局传输队列">
          <header className="transfer-popover-header">
            <div className="transfer-popover-title">
              <strong>传输任务</strong>
              {totalRate > 0 && <span className="transfer-speed-badge mono">{bytes(totalRate)}/s</span>}
            </div>
            <div className="transfer-popover-actions">
              {history.some(row => row.retry && online[row.retry.targets[0].session]) && <button type="button" className="text-action" onClick={() => {
                const rows = history.filter(row => row.retry && online[row.retry.targets[0].session]);
                const ids = new Set(rows.map(row => row.id));
                setHistory(prev => prev.map(row => ids.has(row.id) ? { ...row, retry: undefined } : row));
                for (const row of rows) if (row.retry) operate(row.retry.targets, row.retry.key, row.retry.server);
                setPopoverTab("active");
              }}>重试失败</button>}
              {history.length > 0 && <button type="button" className="text-action" onClick={() => setHistory([])}>清空记录</button>}
              <button type="button" className="icon" aria-label="关闭传输队列" onClick={() => setPopoverOpen(false)}><X size={14} /></button>
            </div>
          </header>
          <div className="workspace-scopes">
            <button type="button" aria-pressed={flow.paused} disabled={adjusting}
              onClick={() => void configureFlow(!flow.paused, flow.limit)}>{flow.paused ? "继续全部" : "暂停全部"}</button>
            <button type="button" aria-expanded={ratesOpen} aria-pressed={ratesOpen} onClick={() => setRatesOpen(!ratesOpen)}>
              限速 · {flow.limit ? flow.limit / 1048576 + " MiB/s" : "不限速"} {ratesOpen ? "▴" : "▾"}
            </button>
            {ratesOpen && <div className="workspace-scopes" role="group" aria-label="传输限速">
              {[0,1,2,5,10,20,50].map(n => <button type="button" key={n} aria-pressed={flow.limit === n*1048576}
                disabled={adjusting} onClick={() => { setRatesOpen(false); void configureFlow(flow.paused,n*1048576); }}>
                {n ? n+" MiB/s" : "不限速"}</button>)}
            </div>}
          </div>
          <div className="transfer-popover-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={popoverTab === "active"}
              className={popoverTab === "active" ? "selected" : ""}
              onClick={() => setPopoverTab("active")}>
              进行中 <span className="mono">{activeTotal}</span>
            </button>
            <button type="button" role="tab" aria-selected={popoverTab === "completed"}
              className={popoverTab === "completed" ? "selected" : ""}
              onClick={() => setPopoverTab("completed")}>
              已完成 <span className="mono">{completedTotal}</span>
            </button>
          </div>
          <div className="transfer-popover-list">
            {popoverTab === "active" ? (activeTotal ? <>
              {activeEntries.map(([key, batch]) => {
                const pendingFiles = batch.files
                  .map((name, i) => ({ name, state: batch.states?.[i] ?? "等待", index: i }))
                  .filter((entry) => !doneStates.has(entry.state));
                if (!pendingFiles.length) return null;
                const finishedCount = batch.files.length - pendingFiles.length;
                const dirTotalFiles = batch.progress?.totalFiles;
                const dirTotalBytes = batch.progress?.totalBytes;
                const dirCompleted = batch.progress?.completedFiles ?? 0;
                const hasDeterminate = Boolean(batch.total || batch.progress?.total || dirTotalBytes || dirTotalFiles);
                const pct = dirTotalBytes
                  ? Math.min(100, Math.round(((batch.progress?.transferredBytes ?? 0) / dirTotalBytes) * 100))
                  : dirTotalFiles
                    ? Math.min(100, Math.round((dirCompleted / dirTotalFiles) * 100))
                    : batch.progress?.total
                      ? Math.min(100, Math.round((batch.progress.copied / batch.progress.total) * 100))
                      : batch.total ? Math.min(100, Math.round((batch.completed / batch.total) * 100)) : 0;
                const activeSubFiles = batch.progress?.activeFiles ?? [];
                return <div key={key} className="transfer-item">
                  <div className="transfer-item-head">
                    <span className={"transfer-dir " + (batch.upload ? "upload" : "download")} aria-hidden="true">
                      {batch.upload ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                    </span>
                    <strong title={batch.name}>{batch.files.length > 1
                      ? `${batch.files.length} 项${finishedCount ? ` · 已完成 ${finishedCount}` : ""}`
                      : dirTotalFiles ? `${batch.name} (${dirCompleted}/${dirTotalFiles})` : batch.name}</strong>
                    <span className="transfer-server-tag">{batch.server}</span>
                  </div>
                  <progress max={100} value={hasDeterminate ? pct : undefined} />
                  {activeSubFiles.length > 0
                    ? activeSubFiles.map((rel) => <div className="transfer-item-head" key={rel}>
                        <strong title={rel}>{rel}</strong>
                        <span className="muted">{flow.paused ? "已暂停" : "传输中"}</span>
                      </div>)
                    : pendingFiles.map(({ name, state, index }) => <div className="transfer-item-head" key={index}>
                        <strong title={name}>{name}</strong>
                        <span className="muted">{flow.paused && state === "传输中" ? "已暂停" : state}</span>
                      </div>)}
                  <div className="transfer-item-meta">
                    <span className="mono">
                      {dirTotalFiles
                        ? `${pct}% · ${dirCompleted}/${dirTotalFiles} 个文件`
                        : batch.total === undefined
                          ? "已传 " + (batch.completed + dirCompleted) + " 个文件"
                          : `${pct}% · ${batch.completed}/${batch.total}`}
                      {batch.eta ? " · 本批约 " + batch.eta + " 秒" : ""}
                      {batch.rate ? ` · ${bytes(batch.rate)}/s` : ""}
                    </span>
                    <div className="transfer-item-actions">
                      {batch.conflict && <button type="button" className="text-action" onClick={() => { setSelectedConflict(key); setPopoverOpen(false); }}>处理冲突</button>}
                      <button type="button" className="text-action danger" disabled={batch.cancelling} onClick={() => cancelBatch(key)}>取消</button>
                    </div>
                  </div>
                </div>;
              })}
              {queued.map((item) => <div key={item.id} className="transfer-item">
                <ul className="file-queue-items">{item.targets.map((target,i) => <li key={i} title={target.name}>{target.name} · 等待</li>)}</ul>
                <div className="transfer-item-head">
                  <span className={"transfer-dir " + (item.upload ? "upload" : "download")} aria-hidden="true">
                    {item.upload ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                  </span>
                  <strong title={item.name}>{item.name}</strong>
                  <span className="transfer-server-tag">{item.server}</span>
                </div>
                <div className="transfer-item-meta">
                  <span className="muted">{item.targets.length} 项 · 排队 {positions.indexes.get(item.id)} / {positions.totals.get(item.key)}</span>
                  <div className="transfer-item-actions">
                    {positions.indexes.get(item.id) !== 1 ?
                      <button type="button" className="text-action" onClick={() => setQueued(scheduler.prioritize(item.id))}>置顶</button>
                      : positions.totals.get(item.key)! > 1 && (clearing?.key === item.key ? <>
                        <button type="button" className="text-action" onClick={() => setClearing(undefined)}>返回</button>
                        <button type="button" className="text-action danger" onClick={() => {
                          setQueued(scheduler.clearWaiting(item.key, clearing.ids));
                          setClearing(undefined);
                        }}>确认清空</button>
                      </> : <button type="button" className="text-action" onClick={() => setClearing({
                        key: item.key, ids: queued.filter(job => job.key === item.key).map(job => job.id),
                      })}>清空该主机排队</button>)}
                    <button type="button" className="text-action danger" onClick={() => removeQueued(item.id)}>移除</button>
                  </div>
                </div>
              </div>)}
            </> : <p className="transfer-empty muted">当前没有进行中的传输任务</p>)
            : (completedTotal ? <>
              {liveDoneItems.map((item) => <div key={item.id} className="transfer-item done">
                <div className="transfer-item-head">
                  <span className={"transfer-dir " + (item.upload ? "upload" : "download")} aria-hidden="true">
                    {item.upload ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                  </span>
                  <strong title={item.name}>{item.name}</strong>
                  <span className="transfer-server-tag">{item.server}</span>
                </div>
                <div className="transfer-item-meta">
                  <span className={item.state === "失败" ? "inline-error" : item.state === "已完成" ? "transfer-state-done" : "muted"}>{item.state}</span>
                  <span className="muted">本批实时</span>
                </div>
              </div>)}
              {history.map((item) => <div key={item.id} className="transfer-item done">
                <div className="transfer-item-head">
                  <span className={"transfer-dir " + (item.upload ? "upload" : "download")} aria-hidden="true">
                    {item.upload ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                  </span>
                  <strong title={item.name}>{item.name}</strong>
                  <span className="transfer-server-tag">{item.server}</span>
                </div>
                <div className="transfer-item-meta">
                  <span className={item.error ? "inline-error" : "muted"}>{item.summary}</span>
                  <div className="transfer-item-actions">
                    {item.retry && (online[item.retry.targets[0].session] ?
                      <button type="button" className="text-action" onClick={() => {
                        if (!item.retry) return;
                        setHistory(prev => prev.map(row => row.id === item.id ? { ...row, retry: undefined } : row));
                        setPopoverTab("active");
                        operate(item.retry.targets, item.retry.key, item.retry.server);
                      }}>重试</button> : <span className="muted">原会话已断开</span>)}
                    <span className="mono muted">{formatTime(item.at)}</span>
                  </div>
                </div>
              </div>)}
            </> : <p className="transfer-empty muted">暂无已完成项</p>)}
          </div>
        </div>}
      </div>;
    })(), queueTarget)}
  </section>;
}
