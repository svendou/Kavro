
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Channel } from "@tauri-apps/api/core";
import { ArrowDownToLine, ArrowUp, ArrowUpFromLine, ChevronUp, File, Folder, FolderOpen, Link2, Maximize2, Minimize2, Minus, RefreshCw, Unlink2 } from "lucide-react";
import { bytes, hasDesktop, message, request } from "./data";
import type { Directory, Entry, Progress } from "./data";

export type DockMode = "collapsed" | "split" | "full";
type DirectoryState = { data?: Directory; pending: boolean; error?: string; navigate: (path: string) => void; refresh: () => void };

function useDirectory(active: boolean, id: string | null, followPath = ""): DirectoryState {
  const [query, setQuery] = useState({ id, path: "", revision: 0 });
  const [data, setData] = useState<{ id: string | null; dir: Directory }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const path = query.id === id ? query.path : "";
  useEffect(() => {
    if (!active || !hasDesktop) return;
    let current = true;
    setPending(true);
    setError(undefined);
    void request<Directory>("list_files", { id, path }).then((dir) => {
      if (current) setData({ id, dir });
    }).catch((err) => {
      if (current) setError(message(err));
    }).finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [id, active, path, query.revision]);
  useEffect(() => {
    if (id && followPath) setQuery((query) => ({ id, path: followPath, revision: query.revision + 1 }));
  }, [id, followPath]);
  const dir = data?.id === id ? data?.dir : undefined;
  return {
    data: dir,
    pending: active && pending,
    error: active ? error : undefined,
    navigate: (path) => setQuery((query) => ({ id, path, revision: query.revision + 1 })),
    refresh: () => setQuery((query) => ({ id, path: dir?.path ?? path, revision: query.revision + 1 })),
  };
}

function FileBrowser({ remote, enabled, dir, busy, transfer, manual, actions }: {
  remote: boolean;
  enabled: boolean;
  dir: DirectoryState;
  busy: boolean;
  transfer: (entry: Entry) => void;
  manual?: () => void;
  actions?: ReactNode;
}) {
  const [input, setInput] = useState<string>();
  function go(path: string) {
    setInput(undefined);
    manual?.();
    dir.navigate(path);
  }
  return <section className="file-browser" aria-label={remote ? "远端文件" : "本地文件"}>
    <form className="file-toolbar" onSubmit={(event) => { event.preventDefault(); go(input ?? dir.data?.path ?? ""); }}>
      <span>{remote ? "远端" : "本地"}</span>
      <input aria-label={remote ? "远端路径" : "本地路径"} spellCheck={false} disabled={!enabled} placeholder={remote ? "连接 SSH 后可用" : "~"} value={input ?? dir.data?.path ?? ""} onChange={(event) => setInput(event.target.value)} onBlur={() => setInput(undefined)} />
      <button type="button" className="icon" title="上一级" aria-label="上一级" disabled={!dir.data?.parent} onClick={() => go(dir.data!.parent!)}><ArrowUp size={15} /></button>
      <button type="button" className="icon" title="刷新目录" aria-label="刷新目录" disabled={!enabled} onClick={dir.refresh}><RefreshCw size={15} className={dir.pending ? "spin" : ""} /></button>
      {actions}
    </form>
    <div className="file-columns"><span>名称</span><span>大小</span><span /></div>
    <div className="file-list">
      {dir.error && <p className="inline-error" role="alert">{dir.error}</p>}
      {!dir.data?.entries.length && !dir.error && <div className="inline-empty"><FolderOpen size={22} /><span>{!enabled ? "等待 SSH 连接" : !hasDesktop ? "桌面应用中可浏览文件" : dir.pending ? "正在读取目录…" : "此目录为空"}</span></div>}
      {dir.data?.entries.map((entry) => <div className="file-row" key={entry.name}>
        {entry.dir ? <button className="file-name" title={entry.name} onClick={() => {
          const base = dir.data!.path;
          const separator = !remote && base.includes("\\") ? "\\" : "/";
          go(base.endsWith(separator) ? base + entry.name : base + separator + entry.name);
        }}><Folder size={15} /><span>{entry.name}</span></button> :
          <span className="file-name" title={entry.name}><File size={15} /><span>{entry.name}</span></span>}
        <span className="mono file-bytes">{entry.bytes !== null ? bytes(entry.bytes) : "—"}</span>
        {!entry.dir && <button className="icon file-transfer" type="button" disabled={busy} title={remote ? "下载到本地目录" : "上传到远端目录"} aria-label={(remote ? "下载 " : "上传 ") + entry.name} onClick={() => transfer(entry)}>
          {remote ? <ArrowDownToLine size={15} /> : <ArrowUpFromLine size={15} />}
        </button>}
      </div>)}
    </div>
  </section>;
}

export function FileDock({ mode, setMode, session, cwd }: {
  mode: DockMode; setMode: (mode: DockMode) => void; session: string | null; cwd?: string;
}) {
  const [follow, setFollow] = useState(true);
  const [job, setJob] = useState<{ name: string; progress?: Progress }>();
  const [result, setResult] = useState<{ text: string; error?: boolean }>();
  const local = useDirectory(true, null);
  const remote = useDirectory(Boolean(session), session, follow ? cwd : undefined);
  async function transfer(entry: Entry, upload: boolean) {
    if (!session || !local.data || !remote.data || job) return;
    const progress = new Channel<Progress>();
    setJob({ name: entry.name });
    setResult(undefined);
    progress.onmessage = (value) => setJob((current) => current ? { ...current, progress: value } : current);
    try {
      await request("transfer_file", { id: session, localDir: local.data.path, remoteDir: remote.data.path, name: entry.name, upload, progress });
      setResult({ text: (upload ? "已上传 " : "已下载 ") + entry.name });
      (upload ? remote : local).refresh();
    } catch (error) {
      setResult({ text: message(error), error: true });
    } finally {
      setJob(undefined);
    }
  }
  const progress = job?.progress;
  const progressValue = progress?.total ? Math.min(100, progress.copied / progress.total * 100) : 0;
  const locked = Boolean(job) || !session || !local.data || !remote.data;
  return <section className={"island file-dock " + mode} aria-label="SFTP 文件管理">
    {mode === "collapsed" && <header className="panel-header">
      <button className="file-restore" title="展开文件面板" onClick={() => setMode("split")}>
        <FolderOpen size={16} /><strong>Xftp 文件传输</strong><span className="filename mono">{remote.data?.path ?? "未连接"}</span>
        {job && <><progress aria-label="传输进度" max={100} value={progressValue} /><span className="mono">{Math.round(progressValue)}%</span></>}
        <ChevronUp size={16} />
      </button>
      <button className="icon" type="button" title="全屏文件管理" aria-label="全屏文件管理" onClick={() => setMode("full")}><Maximize2 size={16} /></button>
    </header>}
    {mode !== "collapsed" && <>
      <div className="file-sides">
        <FileBrowser remote={false} enabled dir={local} busy={locked} transfer={(entry) => void transfer(entry, true)} />
        <FileBrowser remote enabled={Boolean(session)} dir={remote} busy={locked} transfer={(entry) => void transfer(entry, false)} manual={() => setFollow(false)} actions={<div className="panel-actions file-actions">
          <button type="button" className={"icon" + (follow ? " selected" : "")} title="跟随终端目录" aria-label="跟随终端目录" aria-pressed={follow} onClick={() => setFollow((value) => !value)}>{follow ? <Link2 size={15} /> : <Unlink2 size={15} />}</button>
          <button type="button" className="icon" title="收起文件面板" aria-label="收起文件面板" onClick={() => setMode("collapsed")}><Minus size={16} /></button>
          <button type="button" className="icon" title={mode === "full" ? "还原文件面板" : "放大文件面板"} aria-label={mode === "full" ? "还原文件面板" : "放大文件面板"} onClick={() => setMode(mode === "full" ? "split" : "full")}>
            {mode === "full" ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>} />
      </div>
      <footer className="transfer-status" role="status">
        <ArrowUpFromLine size={14} />
        <span className={result?.error ? "inline-error" : ""}>{job?.name ?? result?.text ?? "传输队列为空"}</span>
        {job && <><progress aria-label="传输进度" max={100} value={progressValue} /><span className="mono">{Math.round(progressValue)}%</span></>}
      </footer>
    </>}
  </section>;
}
