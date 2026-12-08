import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Channel } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpFromLine, ChevronUp, File, FileCode2, FileText, FolderPlus, FolderOpen, Link2, Maximize2, Minimize2, Minus, RefreshCw, Unlink2 } from "lucide-react";
import { bytes, hasDesktop, id, message, request } from "./data";
import type { Directory, Entry, Progress } from "./data";
import type { Preferences } from "./preferences";
import type { EditFile } from "./FileEditor";
import { ActionMenu, FolderIcon, Modal } from "./ui";

const loadEditor = () => import("./FileEditor");
const FileEditor = lazy(() => loadEditor().then(({ FileEditor }) => ({ default: FileEditor })));
const windowsDrop = hasDesktop && /Windows/i.test(navigator.userAgent);
type DroppedEntry = { name: string; file: File } | { name: string; localDir: string };
type Transfer = { session: string; localDir: string; remoteDir: string; name: string; upload: boolean; file?: File };

export type DockMode = "collapsed" | "split" | "full";
type DirectoryState = { data?: Directory; pending: boolean; error?: string; navigate: (path: string) => void; refresh: () => void };

function useDirectory(active: boolean, id: string | null, followPath: string, timeout: number, startPath: string, refreshFiles: number): DirectoryState {
  const [query, setQuery] = useState({ id, path: "", revision: 0 });
  const [data, setData] = useState<{ id: string | null; dir: Directory }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const path = (query.id === id ? query.path : "") || startPath;
  useEffect(() => {
    if (!active || !hasDesktop) return;
    let current = true;
    setPending(true);
    setError(undefined);
    void request<Directory>("list_files", { id, path, timeout }).then((dir) => {
      if (current) setData({ id, dir });
    }).catch((err) => {
      if (current) setError(message(err));
    }).finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [id, active, path, query.revision, timeout, refreshFiles]);
  useEffect(() => {
    if (id && followPath) setQuery((query) => query.id === id && query.path === followPath
      ? query : { id, path: followPath, revision: query.revision + 1 });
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

type FileChange = { action: "create" | "rename" | "delete"; name: string; next?: string };
type FileAction = (action: FileChange["action"] | "edit", entry?: Entry) => void;
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const fileType = (entry: Entry) => entry.dir ? "文件夹" : entry.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? "文件";

function FileBrowser({ remote, enabled, dir, busy, transfer, manual, actions, manage, columns, hiddenFiles, openFile, dropFiles }: {
  remote: boolean;
  enabled: boolean;
  dir: DirectoryState;
  busy: boolean;
  transfer: (entry: Entry) => void;
  manual?: () => void;
  actions?: ReactNode;
  manage: FileAction;
  columns: string[];
  hiddenFiles: boolean;
  openFile: "edit" | "download";
  dropFiles?: (files: DroppedEntry[]) => void;
}) {
  const [input, setInput] = useState<string>();
  const [selection, setSelection] = useState<{ path: string; name: string }>();
  const [dropHover, setDropHover] = useState(false);
  const dropList = useRef<HTMLDivElement>(null);
  const dropHandler = useRef(dropFiles);
  dropHandler.current = dropFiles;
  useEffect(() => {
    if (!windowsDrop || !remote) return;
    let current = true;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!current) return;
      if (payload.type === "leave") {
        setDropHover(false);
        return;
      }
      const bounds = dropList.current?.getBoundingClientRect();
      const { x, y } = payload.position.toLogical(window.devicePixelRatio);
      const over = Boolean(bounds && x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom
        && dropHandler.current && !document.querySelector("dialog[open]"));
      setDropHover(over && payload.type !== "drop");
      if (payload.type !== "drop" || !over) return;
      const entries = payload.paths.flatMap((path) => {
        const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
        return index >= 0 && index < path.length - 1
          ? [{ name: path.slice(index + 1), localDir: path.slice(0, index + 1) }] : [];
      });
      dropHandler.current?.(entries);
    });
    return () => {
      current = false;
      void listener.then((unlisten) => unlisten(), () => undefined);
    };
  }, [remote]);
  const [context, setContext] = useState<{ name: string; x: number; y: number }>();
  const [sort, setSort] = useState<{ column: "name" | "bytes" | "modified" | "type"; descending: boolean }>({ column: "name", descending: false });
  const [pageSize, setPageSize] = useState(150);
  useEffect(() => {
    setPageSize(150);
    if (dropList.current) dropList.current.scrollTop = 0;
  }, [dir.data?.path, sort]);
  const entries = useMemo(() => (dir.data?.entries ?? []).filter((entry) => hiddenFiles || !entry.name.startsWith(".")).sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    const delta = sort.column === "name" ? nameOrder.compare(a.name, b.name)
      : sort.column === "type" ? nameOrder.compare(fileType(a), fileType(b)) : (a[sort.column] ?? -1) - (b[sort.column] ?? -1);
    return (sort.descending ? -delta : delta) || nameOrder.compare(a.name, b.name);
  }), [dir.data?.entries, hiddenFiles, sort]);
  function go(path: string) {
    setInput(undefined);
    manual?.();
    dir.navigate(path);
  }
  function openEntry(entry: Entry) {
    if (!entry.dir) {
      if (remote && openFile === "edit") manage("edit", entry);
      else if (!busy) transfer(entry);
      return;
    }
    const base = dir.data!.path;
    if (!remote && base === "此电脑") { go(entry.name); return; }
    const separator = !remote && base.includes("\\") ? "\\" : "/";
    go(base.endsWith(separator) ? base + entry.name : base + separator + entry.name);
  }
  return <section className={"file-browser" + (columns.includes("bytes") ? "" : " no-size") + (columns.includes("modified") ? "" : " no-date") + (columns.includes("type") ? " with-type" : "")} aria-label={remote ? "远端文件" : "本地文件"}>
    <form className="file-toolbar" onSubmit={(event) => { event.preventDefault(); go(input ?? dir.data?.path ?? ""); }}>
      <span>{remote ? "远端" : "本地"}</span>
      <input aria-label={remote ? "远端路径" : "本地路径"} spellCheck={false} disabled={!enabled} placeholder={remote ? "连接 SSH 后可用" : "~"} value={input ?? dir.data?.path ?? ""} onChange={(event) => setInput(event.target.value)} onBlur={() => setInput(undefined)} />
      <button type="button" className="icon" title="上一级" aria-label="上一级" disabled={!dir.data?.parent} onClick={() => go(dir.data!.parent!)}><ArrowUp size={15} /></button>
      <button type="button" className="icon" title="刷新目录" aria-label="刷新目录" disabled={!enabled} onClick={dir.refresh}><RefreshCw size={15} className={dir.pending ? "spin" : ""} /></button>
      <button type="button" className="icon" title="新建目录" aria-label={remote ? "新建远端目录" : "新建本地目录"} disabled={!dir.data || dir.data.path === "此电脑" || dir.pending} onClick={() => manage("create")}><FolderPlus size={15} /></button>
      {actions}
    </form>
    <div className="file-columns">
      {([["name", "名称"], ["bytes", "大小"], ["modified", "修改时间"], ["type", "类型"]] as const).filter(([key]) => key === "name" || columns.includes(key)).map(([key, label]) =>
        <button key={key} className={"file-sort file-" + key} aria-label={label + (sort.column === key ? (sort.descending ? "，降序" : "，升序") : "")}
          onClick={() => setSort({ column: key, descending: sort.column === key && !sort.descending })}>
          {label}{sort.column === key && (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
        </button>)}
      <span /><span />
    </div>
    <div ref={dropList} className={"file-list" + (dropHover ? " drop-target" : "")} onDragOver={(event) => {
      if (!dropFiles || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDropHover(true);
    }} onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropHover(false);
    }} onDrop={(event) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropHover(false);
      if (!windowsDrop && dropFiles) dropFiles(Array.from(event.dataTransfer.files, (file) => ({ name: file.name, file })));
    }} onContextMenu={(event) => {
      event.preventDefault();
      if (dir.data && !dir.pending) setContext({ name: "", x: event.clientX, y: event.clientY });
    }}>
      {dir.data?.parent && <div className="file-row"><button type="button" className="file-name file-parent" title="返回上一级"
        aria-label="返回上一级" disabled={dir.pending} onClick={(event) => { if (event.detail < 2) go(dir.data!.parent!); }}><FolderIcon /><span>..</span></button></div>}
      <ActionMenu label="目录操作" contextOnly context={context?.name === "" ? context : undefined}
        items={[{ label: "新建文件夹", action: () => manage("create") }, { label: "刷新目录", action: dir.refresh }]} />
      {dir.error && <p className="inline-error" role="alert">{dir.error}</p>}
      {!entries.length && !dir.error && <div className="inline-empty"><FolderOpen size={22} /><span>{!enabled ? "等待 SSH 连接" : !hasDesktop ? "桌面应用中可浏览文件" : dir.pending ? "正在读取目录…" : "此目录为空"}</span></div>}
      {entries.slice(0, pageSize).map((entry) => <div className={"file-row" + (selection?.path === dir.data?.path && selection?.name === entry.name ? " selected" : "")} key={entry.name}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setContext({ name: entry.name, x: event.clientX, y: event.clientY });
        }}>
        <button type="button" className="file-name" title={entry.name}
          aria-pressed={selection?.path === dir.data?.path && selection?.name === entry.name}
          onClick={() => setSelection({ path: dir.data!.path, name: entry.name })}
          onDoubleClick={() => openEntry(entry)}
          onKeyDown={(event) => {
            if (!["Enter", "F2", "Delete"].includes(event.key)) return;
            event.preventDefault();
            if (event.key === "Enter") openEntry(entry);
            else if (dir.data?.path !== "此电脑") manage(event.key === "F2" ? "rename" : "delete", entry);
          }}>
          {entry.dir ? <FolderIcon /> : /\.(sh|bash|zsh|fish|ps1|bat|cmd|py|rb|pl)$/i.test(entry.name) ? <FileCode2 size={15} className="file-script" />
            : /\.(log|out|txt|md)$/i.test(entry.name) ? <FileText size={15} className="file-text" />
            : /\.(conf|cfg|ya?ml|json|toml|ini|env)(\.|$)/i.test(entry.name) || entry.name === "Dockerfile"
              ? <FileCode2 size={15} className="file-config" /> : <File size={15} className="file-generic" />}
          <span>{entry.name}</span>
        </button>
        {columns.includes("bytes") && <span className="mono file-bytes">{entry.bytes !== null ? bytes(entry.bytes) : "—"}</span>}
        {columns.includes("modified") && <time className="mono file-modified" title={entry.modified == null ? undefined : dateFormat.format(entry.modified * 1000)}>{entry.modified == null ? "—" : dateFormat.format(entry.modified * 1000)}</time>}
        {columns.includes("type") && <span className="file-type" title={fileType(entry)}>{fileType(entry)}</span>}
        {dir.data?.path !== "此电脑" ? <button className="icon file-transfer" type="button" disabled={busy} title={remote ? "下载到本地目录" : "上传到远端目录"} aria-label={(remote ? "下载 " : "上传 ") + entry.name} onClick={() => transfer(entry)}>
          {remote ? <ArrowDownToLine size={15} /> : <ArrowUpFromLine size={15} />}
        </button> : <span />}
        <ActionMenu disabled={dir.data?.path === "此电脑"} label={entry.name + " 操作"} context={context?.name === entry.name ? context : undefined} items={[
          ...(remote && !entry.dir ? [{ label: "在线编辑", action: () => manage("edit", entry) }] : []),
          { label: remote ? "下载" : "上传", disabled: busy, action: () => transfer(entry) },
          { label: "重命名", action: () => manage("rename", entry) },
          { label: "删除", danger: true, action: () => manage("delete", entry) },
        ]} />
      </div>)}
      {entries.length > pageSize && <button className="pill file-more" type="button"
        onClick={() => setPageSize((size) => size + 150)}>显示更多 · {entries.length - pageSize} 项</button>}
    </div>
  </section>;
}

export function FileDock({ mode, setMode, session, cwd, options, refreshFiles, dark }: {
  mode: DockMode; setMode: (mode: DockMode) => void; session: string | null; cwd?: string;
  options: Preferences["sftp"]; refreshFiles: number; dark: boolean;
}) {
  const [follow, setFollow] = useState(options.follow);
  useEffect(() => setFollow(options.follow), [options.follow]);
  const [edit, setEdit] = useState<EditFile>();
  const editRequest = useRef(0);
  const [changing, setChanging] = useState(false);
  const [actionError, setActionError] = useState("");
  const [manage, setManage] = useState<{ session: string | null; directory: string; action: FileChange["action"]; entry?: Entry }>();
  const [conflict, setConflict] = useState<{ name: string; resolve: (overwrite: boolean) => void }>();
  const [job, setJob] = useState<{ token: string; name: string; progress?: Progress }>();
  const transferBusy = useRef(false);
  const cancelled = useRef(false);
  const [result, setResult] = useState<{ text: string; error?: boolean }>();
  const local = useDirectory(mode !== "collapsed", null, "", options.timeout, options.localPath, refreshFiles);
  const remote = useDirectory(mode !== "collapsed" && Boolean(session), session, follow ? cwd ?? "" : "", options.timeout, "", refreshFiles);
  async function operate(targets: Transfer[]) {
    if (transferBusy.current || !targets.length) return;
    transferBusy.current = true;
    cancelled.current = false;
    let completed = 0;
    setResult(undefined);
    try {
      for (const { file, ...target } of targets) {
        const token = id();
        const progress = new Channel<Progress>();
        progress.onmessage = (value) => setJob((current) => current?.token === token ? { ...current, progress: value } : current);
        async function send(overwrite: boolean) {
          if (cancelled.current) throw new Error("传输已取消");
          setJob({ token, name: target.name });
          const args = { ...target, id: target.session, overwrite, progress, token };
          if (!file) {
            await request("transfer_file", args);
            return;
          }
          const staged = await request<string>("start_dropped_file", { name: target.name });
          try {
            for (let offset = 0; offset < file.size; offset += 262144) {
              if (cancelled.current) throw new Error("传输已取消");
              const chunk = new Uint8Array(await file.slice(offset, offset + 262144).arrayBuffer());
              await request("append_dropped_file", { token: staged, chunk: Array.from(chunk) });
            }
            if (cancelled.current) throw new Error("传输已取消");
            await request("transfer_file", { ...args, staged });
          } finally {
            await request("discard_dropped_file", { token: staged }).catch(() => undefined);
          }
        }
        try {
          await send(false);
        } catch (error) {
          if (message(error) !== "KAVRO_TARGET_EXISTS") throw error;
          setJob(undefined);
          const overwrite = await new Promise<boolean>((resolve) => setConflict({ name: target.name, resolve }));
          if (!overwrite) continue;
          await send(true);
        }
        completed++;
      }
      setResult({ text: (targets[0].upload ? "已上传 " : "已下载 ") + completed + " 项" });
    } catch (error) {
      setResult({ text: message(error), error: true });
    } finally {
      if (completed) (targets[0].upload ? remote : local).refresh();
      transferBusy.current = false;
      setJob(undefined);
    }
  }
  function finishConflict(overwrite: boolean) {
    conflict?.resolve(overwrite);
    setConflict(undefined);
  }
  function uploadDropped(items: DroppedEntry[]) {
    const remoteDir = remote.data?.path;
    if (!session || !remoteDir || remote.pending) return;
    void operate(items.map((item) => ({
      ...item, session, remoteDir, localDir: "localDir" in item ? item.localDir : "", upload: true,
    })));
  }
  function transfer(entry: Entry, upload: boolean) {
    if (!session || !local.data || local.data.path === "此电脑" || !remote.data || local.pending || remote.pending) return;
    void operate([{ session, localDir: local.data.path, remoteDir: remote.data.path, name: entry.name, upload }]);
  }
  function openAction(isRemote: boolean, action: FileChange["action"] | "edit", entry?: Entry) {
    const directory = (isRemote ? remote : local).data?.path;
    if (!directory || directory === "此电脑" || (isRemote && !session)) return;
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
    } else setManage({ session: isRemote ? session : null, directory, action, entry });
  }
  async function finishChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manage || changing) return;
    const next = String(new FormData(event.currentTarget).get("name") ?? "");
    const change = { action: manage.action, name: manage.entry?.name ?? next, next };
    if (manage.action === "rename" && change.name === next) { setManage(undefined); return; }
    setChanging(true);
    setActionError("");
    try {
      await request("change_file", { id: manage.session, directory: manage.directory, change });
      (manage.session ? remote : local).refresh();
      setManage(undefined);
      setResult({ text: "文件操作已完成" });
    } catch (error) {
      setActionError(message(error));
    } finally {
      setChanging(false);
    }
  }
  const progress = job?.progress;
  const progressValue = progress?.total ? Math.min(100, progress.copied / progress.total * 100) : 0;
  const locked = Boolean(job || conflict) || !session || !local.data || local.pending || local.data.path === "此电脑" || !remote.data || remote.pending;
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
      <div className={"file-sides " + options.layout}>
        {options.layout !== "remote" && <FileBrowser remote={false} enabled dir={local} busy={locked} columns={options.localColumns} hiddenFiles={options.hidden} openFile={options.openFile} transfer={(entry) => transfer(entry, true)} manage={(action, entry) => openAction(false, action, entry)} />}
        <FileBrowser remote dropFiles={session && remote.data && !remote.pending && !job && !conflict ? uploadDropped : undefined} enabled={Boolean(session)} dir={remote} busy={locked} columns={options.remoteColumns} hiddenFiles={options.hidden} openFile={options.openFile} transfer={(entry) => transfer(entry, false)} manage={(action, entry) => openAction(true, action, entry)} manual={() => setFollow(false)} actions={<div className="panel-actions file-actions">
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
        {job && <><progress aria-label="传输进度" max={100} value={progressValue} /><span className="mono">{Math.round(progressValue)}%</span>
          <button type="button" className="pill" onClick={() => { cancelled.current = true; void request("cancel_transfer", { token: job.token }); }}>取消传输</button></>}
      </footer>
    </>}
    {conflict && <Modal title="目标文件已存在" dismiss={() => finishConflict(false)}>
      <div className="dialog-content"><p>覆盖「{conflict.name}」？传输完成后会替换目标文件。</p></div>
      <footer className="dialog-actions">
        <button className="pill" onClick={() => finishConflict(false)}>跳过</button>
        <button className="pill danger" onClick={() => finishConflict(true)}>覆盖</button>
      </footer>
    </Modal>}
    {manage && <Modal title={manage.action === "create" ? "新建目录" : manage.action === "rename" ? "重命名" : "删除文件"}
      dismiss={() => { if (!changing) setManage(undefined); }}>
      <form onSubmit={finishChange}>
        <div className="dialog-content">
          {manage.action === "delete"
            ? <p>删除「{manage.entry?.name}」？目录必须为空。</p>
            : <label className="file-name-input">名称<input name="name" defaultValue={manage.entry?.name} required autoFocus /></label>}
          {actionError && <p className="inline-error" role="alert">{actionError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="pill" disabled={changing} onClick={() => setManage(undefined)}>取消</button>
          <button className={manage.action === "delete" ? "pill danger" : "pill primary"} disabled={changing}>{changing ? "正在处理…" : "确认"}</button>
        </footer>
      </form>
    </Modal>}
    {edit && <Suspense fallback={<p className="muted" role="status">正在加载编辑器…</p>}><FileEditor key={JSON.stringify([edit.session, edit.directory, edit.name])} file={edit} dark={dark} dismiss={() => setEdit(undefined)} saved={() => {
      remote.refresh();
      setResult({ text: "已保存 " + edit.name });
    }} /></Suspense>}
  </section>;
}
