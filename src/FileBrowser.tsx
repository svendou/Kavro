import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowLeft as BackDir,
  ArrowRight as NextDir,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  ChevronRight,
  Eye,
  EyeOff,
  File,
  FileCode2,
  FileText,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Search as FileSearch,
  X,
} from "lucide-react";
import { FileTools, type Tool } from "./FileTools";
import { searchTerms, matchRank } from "./workspaceSearch";
import { bytes, hasDesktop, nativeDropPoint, isWindows, id } from "./data";
import type { Directory, Entry } from "./data";
import { isMac } from "./preferences";
import { ActionMenu, FolderIcon, Modal, RowSkeleton } from "./ui";
import {
  childPath,
  fileDateFormat as dateFormat,
  fileEntryType as fileType,
  fileNameOrder as nameOrder,
  filePathParts,
} from "./fileDockUtils";

export type LocalFile = { name: string; localDir: string };
export type DroppedEntry = { name: string; file: File } | LocalFile;
export type DirectoryState = {
  data?: Directory;
  pending: boolean;
  navigating: boolean;
  refreshed: boolean;
  error?: string;
  navigate: (path: string) => void;
  refresh: (manual?: boolean) => void;
};
export type FileChange = { action: "create" | "createFile" | "rename" | "delete"; name: string; next?: string };
export type FileAction = (action: FileChange["action"] | "edit" | "permissions", entries?: Entry[]) => void;
export type FileDrag = { source: string; session: string | null; names: string[] };
export type SelectionBox = { left: number; top: number; width: number; height: number };
type FileDragPreview = { x: number; y: number; label: string; directory?: string; move?: boolean };
const selectionModifier = (event: { ctrlKey: boolean; metaKey: boolean }) => (isMac ? event.metaKey : event.ctrlKey);

export function FileBrowser({ peer, bookmarkHost, remote, serverName, session, enabled, dir, busy, transfer, transferDrop, manual, actions, manage, columns, hiddenFiles, openFile, dropFiles, pasteFiles, browse, operationBusy }: {
  remote: boolean;
  serverName?: string;
  session: string | null;
  enabled: boolean;
  dir: DirectoryState;
  busy: boolean;
  peer?: Directory;
  bookmarkHost?: string;
  operationBusy: boolean;
  transfer: (entries: Entry[]) => void;
  transferDrop: (drag: FileDrag, destination: string, move: boolean) => void;
  manual?: () => void;
  actions?: ReactNode;
  manage: FileAction;
  columns: string[];
  hiddenFiles: boolean;
  openFile: "edit" | "download";
  dropFiles?: (files: DroppedEntry[], destination: string) => void;
  pasteFiles?: () => void;
  browse?: () => void;
}) {
  const [input, setInput] = useState<string>();
  const crumbs = useRef<HTMLDivElement>(null);
  const editingPath = input !== undefined;
  useEffect(() => { if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth; }, [dir.data?.path, editingPath]);
  const [showHidden, setShowHidden] = useState(hiddenFiles);
  useEffect(() => setShowHidden(hiddenFiles), [hiddenFiles]);
  const [selection, setSelection] = useState<{ scope: string; anchor: string; names: Set<string> }>();
  const [selectionBox, setSelectionBox] = useState<SelectionBox>();
  const [dragPreview, setDragPreview] = useState<FileDragPreview>();
  const cancelGesture = useRef<() => void>(undefined);
  const [dropHover, setDropHover] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState(false);
  useEffect(() => {
    if (!refreshFeedback) return;
    const timer = window.setTimeout(() => setRefreshFeedback(false), 440);
    return () => window.clearTimeout(timer);
  }, [refreshFeedback]);
  const refreshing = dir.pending || refreshFeedback;
  const manageDisabled = dir.pending || (remote && operationBusy) || dir.data?.path === "此电脑";
  const dropList = useRef<HTMLDivElement>(null);
  const dropHandler = useRef(dropFiles);
  dropHandler.current = dropFiles;

  function dropDirectory(x: number, y: number) {
    const list = dropList.current;
    const item = document.elementFromPoint(x, y);
    if (!list || !item || !list.contains(item) || document.querySelector("dialog[open]")) return;
    const folder = item.closest<HTMLElement>(".file-row[data-file-directory]");
    return folder?.dataset.fileDirectory || list.dataset.fileDirectory;
  }
  useEffect(() => {
    if (!hasDesktop || !remote) return;
    let current = true;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!current) return;
      if (payload.type === "leave") {
        setDropHover(false);
        return;
      }
      const { x, y } = nativeDropPoint(payload.position);
      const destination = dropHandler.current && dropDirectory(x, y);
      setDropHover(Boolean(destination) && payload.type !== "drop");
      if (payload.type !== "drop" || !destination) return;
      const entries = payload.paths.flatMap((path) => {
        const index = isWindows ? Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) : path.lastIndexOf("/");
        return index >= 0 && index < path.length - 1
          ? [{ name: path.slice(index + 1), localDir: path.slice(0, index + 1) }] : [];
      });
      dropHandler.current?.(entries, destination);
    });
    return () => {
      current = false;
      void listener.then((unlisten) => unlisten(), () => undefined);
    };
  }, [remote]);
  const [context, setContext] = useState<{ name: string; x: number; y: number }>();
  const [sort, setSort] = useState<{ column: "name" | "bytes" | "modified" | "type"; descending: boolean }>({ column: "name", descending: false });
  const [filter, setFilter] = useState<string>();
  const [kind, setKind] = useState("all");
  const folderKey = JSON.stringify([remote ? session : null, dir.data?.path]);
  function resetFilter() {
    setFilter(undefined);
    setKind("all");
    setSelection(undefined);
    setContext(undefined);
  }
  useEffect(resetFilter, [folderKey]);
  const [pageSize, setPageSize] = useState(150);
  useEffect(() => {
    setPageSize(150);
    if (dropList.current) dropList.current.scrollTop = 0;
  }, [folderKey, sort, filter, kind, showHidden]);
  const sortedEntries = useMemo(() => (dir.data?.entries ?? []).filter((entry) => showHidden || !entry.name.startsWith(".")).sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    const delta = sort.column === "name" ? nameOrder.compare(a.name, b.name)
      : sort.column === "type" ? nameOrder.compare(fileType(a), fileType(b)) : (a[sort.column] ?? -1) - (b[sort.column] ?? -1);
    return (sort.descending ? -delta : delta) || nameOrder.compare(a.name, b.name);
  }), [dir.data?.entries, showHidden, sort]);
  const entries = useMemo(() => {
    const terms = searchTerms(filter ?? "");
    if (!terms.length && kind === "all") return sortedEntries;
    return sortedEntries.filter(entry => (kind === "all" || entry.dir === (kind === "folders"))
      && Number.isFinite(matchRank(terms, entry.name)));
  }, [filter, kind, sortedEntries]);
  const scope = JSON.stringify([folderKey, filter, kind, showHidden]);
  const selected = selection?.scope === scope ? selection : undefined;
  const visibleEntries = dir.navigating ? [] : entries.slice(0, pageSize);
  const parent = dir.navigating ? undefined : dir.data?.parent;
  const parentDestination = !dir.pending && parent !== "此电脑" ? parent : undefined;
  const latestDrag = useRef({ scope, busy, transferDrop });
  latestDrag.current = { scope, busy, transferDrop };
  useEffect(() => {
    setSelection(undefined);
    setContext(undefined);
    return () => cancelGesture.current?.();
  }, [scope]);

  function groupFor(entry: Entry) {
    return selected?.names.has(entry.name) ? entries.filter((item) => selected.names.has(item.name)) : [entry];
  }

  function range(from: string, to: string) {
    const first = entries.findIndex((entry) => entry.name === from);
    const last = entries.findIndex((entry) => entry.name === to);
    return first < 0 || last < 0 ? [to] : entries.slice(Math.min(first, last), Math.max(first, last) + 1).map((entry) => entry.name);
  }

  function select(name: string, extend: boolean, append: boolean) {
    setContext(undefined);
    if (extend && selected) {
      const names = new Set(append ? selected.names : []);
      for (const member of range(selected.anchor, name)) names.add(member);
      setSelection({ scope, names, anchor: selected.anchor });
      return;
    }
    const names = new Set(append ? selected?.names : []);
    if (append && names.has(name)) names.delete(name);
    else names.add(name);
    setSelection({ scope, names, anchor: name });
  }

  function selectRow(event: MouseEvent<HTMLDivElement>, entry: Entry) {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest(".file-transfer, .menu-trigger")) return;
    if (event.detail > 1) return;
    event.currentTarget.querySelector<HTMLButtonElement>(".file-name")?.focus({ preventScroll: true });
    select(entry.name, event.shiftKey, selectionModifier(event));
  }

  function fileKey(event: KeyboardEvent<HTMLButtonElement>, entry: Entry) {
    const append = selectionModifier(event);
    if (append && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      setSelection({ scope, names: new Set(entries.map((item) => item.name)), anchor: entry.name });
      return;
    }
    if (append && event.key === " ") {
      event.preventDefault();
      select(entry.name, false, true);
      return;
    }
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const index = visibleEntries.indexOf(entry);
      const next = event.key === "Home" ? 0 : event.key === "End" ? visibleEntries.length - 1
        : Math.min(visibleEntries.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)));
      const name = visibleEntries[next]?.name;
      if (!name) return;
      const row = Array.from(dropList.current?.querySelectorAll<HTMLElement>("[data-file-name]") ?? []).find((item) => item.dataset.fileName === name);
      row?.querySelector<HTMLButtonElement>(".file-name")?.focus();
      if (!append || event.shiftKey) {
        if (event.shiftKey && !selected) setSelection({ scope, names: new Set(range(entry.name, name)), anchor: entry.name });
        else select(name, event.shiftKey, append);
      }
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      if (dir.pending || dir.data?.path === "此电脑") return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      if (!selected?.names.has(entry.name)) select(entry.name, false, false);
      setContext({ name: entry.name, x: bounds.left, y: bounds.bottom });
      return;
    }
    if (!["Enter", "F2", "Delete"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Enter") openEntry(entry);
    else if (!manageDisabled) {
      if (event.key === "Delete") manage("delete", groupFor(entry));
      else manage("rename", [entry]);
    }
  }

  function startGesture(event: PointerEvent<HTMLDivElement>) {
    const origin = event.target;
    const list = event.currentTarget;
    const path = dir.data?.path;
    if (event.button !== 0 || !event.isPrimary || !path || dir.pending || !entries.length
      || !(origin instanceof Element) || !list.contains(origin) || origin.closest(".file-columns, .file-transfer, .menu-trigger, .file-parent, .file-more")) return;
    const from = origin.closest<HTMLElement>("[data-file-name]")?.dataset.fileName;
    const sourcePath: string = path;
    cancelGesture.current?.();
    const { pointerId, clientX, clientY } = event;
    const additive = selectionModifier(event);
    const startingNames = additive ? selected?.names : undefined;
    const selectedSource = Boolean(from && selected?.names.has(from));
    const originInName = Boolean(origin.closest(".file-name"));
    const dragNames = !from || additive || event.shiftKey ? [] : selectedSource && selected ? [...selected.names] : [from];
    const transferNames = new Set(dragNames);
    const transferLabel = dragNames.length === 1 ? dragNames[0] : dragNames.length + " 个项目";
    const listRect = list.getBoundingClientRect();
    const startX = clientX - listRect.left - list.clientLeft + list.scrollLeft;
    const startY = clientY - listRect.top - list.clientTop + list.scrollTop;
    let pointerX = clientX;
    let pointerY = clientY;
    let dragged = false;
    let transferGesture = selectedSource && dragNames.length > 0;
    let target: HTMLElement | undefined;
    function hover(next?: HTMLElement) {
      if (next === target) return;
      if (target) {
        target.classList.remove("drop-target");
        delete target.dataset.dropHint;
      }
      target = next;
      if (target) {
        target.classList.add("drop-target");
        const sameSide = target.closest("[data-file-side]") === list.closest("[data-file-side]");
        target.dataset.dropHint = sameSide ? "松开以移动" : remote ? "松开以下载" : "松开以上传";
      }
    }
    function destination(pointer: globalThis.PointerEvent) {
      if (!dragNames.length || latestDrag.current.scope !== scope) return;
      const element = document.elementFromPoint(pointer.clientX, pointer.clientY);
      const pane = element?.closest<HTMLElement>("[data-file-side]");
      if (!pane) return;
      const row = element?.closest<HTMLElement>(".file-row[data-file-directory]");
      if (pane.dataset.fileSide === (remote ? "remote" : "local")) {
        if (sourcePath === "此电脑" || pane.dataset.fileOperationBusy === "true" || !row
          || !(transferGesture || originInName)) return;
        const targetName = row.dataset.fileName;
        if (targetName && dragNames.includes(targetName)) return;
        return row;
      }
      if (latestDrag.current.busy) return;
      return row ?? pane.querySelector<HTMLElement>(".file-list[data-file-directory]") ?? undefined;
    }
    function selectWithinBox() {
      const bounds = list.getBoundingClientRect();
      const viewportLeft = list.scrollLeft;
      const viewportTop = list.scrollTop;
      const viewportRight = viewportLeft + list.clientWidth;
      const viewportBottom = viewportTop + list.clientHeight;
      const localX = pointerX - bounds.left - list.clientLeft + viewportLeft;
      const localY = pointerY - bounds.top - list.clientTop + viewportTop;
      const endX = Math.min(viewportRight, Math.max(viewportLeft, localX));
      const endY = Math.min(viewportBottom, Math.max(viewportTop, localY));
      const left = Math.min(startX, endX);
      const top = Math.min(startY, endY);
      const right = Math.max(startX, endX, left + 1);
      const bottom = Math.max(startY, endY, top + 1);
      const visibleLeft = Math.max(left, viewportLeft);
      const visibleTop = Math.max(top, viewportTop);
      setSelectionBox({
        left: visibleLeft,
        top: visibleTop,
        width: Math.min(right, viewportRight) - visibleLeft,
        height: Math.min(bottom, viewportBottom) - visibleTop,
      });

      const names = new Set(startingNames);
      let firstHit: HTMLElement | undefined;
      for (const row of list.querySelectorAll<HTMLElement>("[data-file-name]")) {
        if (row.offsetTop >= bottom) break;
        if (row.offsetTop + row.offsetHeight <= top) continue;
        names.add(row.dataset.fileName!);
        firstHit ??= row;
      }
      const anchor = from ?? firstHit?.dataset.fileName ?? selected?.anchor;
      setSelection(anchor && names.size ? { scope, anchor, names } : undefined);
      return firstHit;
    }
    function redraw() {
      if (dragged && !target && !transferGesture) selectWithinBox();
    }
    function track(pointer: globalThis.PointerEvent) {
      if (pointer.pointerId !== pointerId) return;
      if (!dragged) {
        const dx = pointer.clientX - clientX;
        const dy = pointer.clientY - clientY;
        if (Math.hypot(dx, dy) < 6) return;
        dragged = true;
        transferGesture ||= dragNames.length > 0 && Math.abs(dx) > Math.abs(dy);
        if (transferGesture && from) setSelection({ scope, anchor: from, names: transferNames });
        setContext(undefined);
      }
      pointer.preventDefault();
      pointerX = pointer.clientX;
      pointerY = pointer.clientY;
      const drop = destination(pointer);
      const previous = target;
      hover(drop);
      if (dragNames.length && (transferGesture || drop)) {
        setDragPreview({ x: pointerX, y: pointerY, label: transferLabel, directory: drop?.dataset.fileDirectory,
          move: drop?.closest<HTMLElement>("[data-file-side]") === list.closest("[data-file-side]") });
        if (drop && !previous && from) {
          setSelectionBox(undefined);
          setSelection({ scope, anchor: from, names: transferNames });
        }
      } else {
        setDragPreview(undefined);
        redraw();
      }
    }
    function cleanup() {
      document.removeEventListener("pointermove", track, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("blur", cleanup);
      list.removeEventListener("scroll", redraw);
      hover();
      setSelectionBox(undefined);
      setDragPreview(undefined);
      cancelGesture.current = undefined;
    }
    function cancel(pointer: globalThis.PointerEvent) {
      if (pointer.pointerId === pointerId) cleanup();
    }
    function finish(pointer: globalThis.PointerEvent) {
      if (pointer.pointerId !== pointerId) return;
      const target = dragged ? destination(pointer) : undefined;
      const drop = target?.dataset.fileDirectory;
      if (dragged && !drop && !transferGesture) {
        pointerX = pointer.clientX;
        pointerY = pointer.clientY;
        selectWithinBox()?.querySelector<HTMLButtonElement>(".file-name")?.focus({ preventScroll: true });
      }
      cleanup();
      if (!dragged) return;
      pointer.preventDefault();
      const suppress = (click: globalThis.MouseEvent) => { click.preventDefault(); click.stopImmediatePropagation(); };
      window.addEventListener("click", suppress, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", suppress, true), 0);
      if (drop && from) {
        setSelection({ scope, anchor: from, names: transferNames });
        const move = target?.closest("[data-file-side]") === list.closest("[data-file-side]");
        latestDrag.current.transferDrop({ source: sourcePath, session, names: dragNames }, drop, move);
      }
    }
    cancelGesture.current = cleanup;
    document.addEventListener("pointermove", track, { capture: true, passive: false });
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", cancel, true);
    window.addEventListener("blur", cleanup);
    list.addEventListener("scroll", redraw);
  }

  const historyKey = remote ? session : "local";
  const [trail, setTrail] = useState({ key: historyKey, paths: [] as string[], index: -1 });
  const destinationIndex = useRef<number | undefined>(undefined);
  const currentPath = dir.data?.path;
  const [tool, setTool] = useState<Tool>();
  const [tabs, setTabs] = useState<(typeof trail)[]>([]);
  function switchDirectoryTab(index: number, close = false) {
    const selected = tabs[index];
    const path = selected?.paths[selected.index];
    if (!path || selected.key !== historyKey) return;
    setTabs(tabs.flatMap((item,i) => i !== index ? [item] : close ? [] : [trail]));
    setTrail(selected);
    destinationIndex.current = undefined;
    go(path);
  }
  useEffect(() => { setTabs([]); setTool(undefined); }, [historyKey]);
  function inspect(mode: Tool["mode"], entries: Entry[]) {
    if (dir.data && (!remote || session)) setTool({ mode, entries, directory: dir.data, peer, session: remote ? session : null });
  }
  const bookmarkKey = "kavro.dirs." + (remote ? "remote." + (bookmarkHost ?? session) : "local");
  const [pinned, setPinned] = useState<string[]>([]);
  useEffect(() => {
    try {
      const paths = JSON.parse(localStorage.getItem(bookmarkKey) ?? "[]");
      setPinned(Array.isArray(paths) ? paths.filter(p => typeof p === "string") : []);
    } catch { setPinned([]); }
  }, [bookmarkKey]);
  useEffect(() => {
    if (dir.error) { destinationIndex.current = undefined; return; }
    if (!currentPath || dir.pending) return;
    const next = destinationIndex.current;
    destinationIndex.current = undefined;
    setTrail(old => {
      if (old.key !== historyKey) return { key: historyKey, paths: [currentPath], index: 0 };
      if (next !== undefined && old.paths[next] === currentPath) return { ...old, index: next };
      if (old.paths[old.index] === currentPath) return old;
      const paths = [...old.paths.slice(0, old.index + 1), currentPath].slice(-80);
      return { key: historyKey, paths, index: paths.length - 1 };
    });
  }, [historyKey, currentPath, dir.pending, dir.error]);
  function go(path: string) {
    setSelection(undefined);
    setContext(undefined);
    setInput(undefined);
    manual?.();
    dir.navigate(path);
  }
  function openEntry(entry: Entry) {
    if (!entry.dir) {
      if (remote && openFile === "edit") { if (!manageDisabled) manage("edit", [entry]); }
      else if (!busy) transfer([entry]);
      return;
    }
    if (!dir.data || dir.pending) return;
    dropList.current?.focus({ preventScroll: true });
    const base = dir.data.path;
    if (!remote && base === "此电脑") { go(entry.name); return; }
    go(childPath(base, entry.name, remote));
  }
  return <section className={"file-browser" + (columns.includes("bytes") ? "" : " no-size") + (columns.includes("modified") ? "" : " no-date") + (columns.includes("type") ? " with-type" : "")} aria-label={remote ? "远端文件" : "本地文件"}
    data-file-side={remote ? "remote" : "local"} data-file-operation-busy={operationBusy || dir.pending}
    data-file-directory={!dir.pending && dir.data?.path !== "此电脑" ? dir.data?.path : undefined}>
    {tool && <FileTools tool={tool} close={() => setTool(undefined)} refresh={() => dir.refresh()} />}
    <form className="file-toolbar" onSubmit={(event) => { event.preventDefault(); go(input ?? dir.data?.path ?? ""); }}>
      {remote
        ? <span className="file-server" title={serverName ? "远端服务器 · " + serverName : "远端服务器"} aria-label={serverName ? "远端服务器 " + serverName : "远端服务器"}>
            <i className={serverName ? "status-dot connected" : "status-dot"} aria-hidden="true" />远端
          </span>
        : <span className="file-server local" title="本地文件系统" aria-label="本地文件系统">
            <i className="status-dot" aria-hidden="true" />本地
          </span>}
      {([-1, 1] as const).map(step => {
        const index = trail.index + step;
        const path = trail.key === historyKey ? trail.paths[index] : undefined;
        const Icon = step < 0 ? BackDir : NextDir;
        const label = step < 0 ? "后退" : "前进";
        return <button key={step} type="button" className="icon" disabled={!enabled || !path || dir.pending}
          title={path || label} aria-label={label} onClick={() => { if (path) { destinationIndex.current = index; go(path); } }}>
          <Icon size={14} /></button>;
      })}
      <ActionMenu label="目录收藏" triggerIcon={<Bookmark size={14} />} disabled={!enabled || !currentPath || dir.pending}
        items={[
          { label: "在新标签打开当前目录", action: () => {
            if (!currentPath) return;
            setTabs([...tabs,trail]);
            setTrail({key:historyKey, paths:[currentPath], index:0});
            manual?.();
          } },
          ...tabs.map((item,i) => ({ label: "标签 " + (i+1) + " · " + item.paths[item.index], action: () => switchDirectoryTab(i) })),
          ...(tabs.length ? [{ label: "关闭当前目录标签", action: () => switchDirectoryTab(tabs.length-1,true) }] : []),
          { label: pinned.includes(currentPath ?? "") ? "取消收藏当前目录" : "收藏当前目录", action: () => {
          if (!currentPath) return;
          const paths = pinned.includes(currentPath) ? pinned.filter(p => p !== currentPath) : [currentPath, ...pinned];
          setPinned(paths);
          try { localStorage.setItem(bookmarkKey, JSON.stringify(paths)); } catch { /* Session only. */ }
        } }, ...pinned.map(path => ({ label: path, action: () => go(path) }))]} />
      <div className="file-path">
        {input !== undefined ? <input autoFocus className="mono" aria-label={remote ? "远端路径" : "本地路径"}
          spellCheck={false} value={input} onChange={(event) => setInput(event.target.value)} onBlur={() => setInput(undefined)}
          onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setInput(undefined); } }} />
          : <div className="file-path-display"><div className="file-path-parts mono" ref={crumbs}>
            {filePathParts(dir.data?.path ?? "", !remote && isWindows).map(({ name, path }) => <button type="button" key={path}
              title={path} disabled={!enabled || dir.pending} onClick={() => go(path)}>{name}</button>)}
            <button type="button" className="file-path-space" tabIndex={-1} aria-hidden="true"
              disabled={!enabled} onClick={() => setInput(dir.data?.path ?? "")}>{!dir.data && (remote ? "连接 SSH 后可用" : "~")}</button>
          </div><button type="button" className="file-path-edit icon" aria-label={remote ? "编辑远端路径" : "编辑本地路径"}
            disabled={!enabled} onClick={() => setInput(dir.data?.path ?? "")}><Pencil size={13} /></button></div>}
      </div>
      <div className="file-tools" role="group" aria-label="目录导航">
      <button type="button" className="icon" title="筛选当前目录" aria-label="筛选当前目录"
        aria-expanded={filter !== undefined} disabled={!enabled || !dir.data}
        onClick={() => filter === undefined ? setFilter("") : resetFilter()}><FileSearch size={15} /></button>
      {!remote && <button type="button" className="icon" title="浏览本地文件夹" aria-label="浏览本地文件夹"
        disabled={!browse} onClick={browse}><FolderOpen size={15} /></button>}
      <button type="button" className="icon" title="上一级" aria-label="上一级" disabled={!dir.data?.parent} onClick={() => go(dir.data!.parent!)}><ArrowUp size={15} /></button>
      <button type="button" className="icon file-refresh" title="刷新目录" aria-label="刷新目录"
        aria-busy={refreshing} data-refresh-feedback={refreshFeedback} data-refreshed={!refreshing && dir.refreshed} disabled={!enabled}
        onClick={() => {
          if (refreshing) return;
          setRefreshFeedback(true);
          dir.refresh(true);
        }}>
        <RefreshCw size={15} />
      </button>
      {dir.refreshed && <span className="file-refresh-status" role="status">{remote ? "远端目录已刷新" : "本地目录已刷新"}</span>}
      </div>
      <div className="file-tools" role="group" aria-label="文件操作">
      <button type="button" className="icon" title="新建目录" aria-label={remote ? "新建远端目录" : "新建本地目录"} disabled={!dir.data || manageDisabled} onClick={() => manage("create")}><FolderPlus size={15} /></button>
      <button type="button" className="icon" title={showHidden ? "隐藏点文件" : "显示点文件"}
        aria-label="显示点文件" aria-pressed={showHidden} disabled={!enabled}
        onClick={() => { setSelection(undefined); setContext(undefined); setShowHidden(!showHidden); }}>
        {showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
      </button>
      </div>
      {actions}
    </form>
    {filter !== undefined && <div className="workspace-scopes file-filter-bar" onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        resetFilter();
        dropList.current?.focus();
      }
    }}>
      <input type="search" autoFocus placeholder="筛选文件名" aria-label="筛选文件名" value={filter}
        onChange={event => { setFilter(event.target.value); setSelection(undefined); setContext(undefined); }} />
      <select aria-label="文件类型" value={kind} onChange={event => {
        setKind(event.target.value); setSelection(undefined); setContext(undefined);
      }}>
        <option value="all">全部类型</option><option value="folders">文件夹</option><option value="files">文件</option>
      </select>
      <span role="status">{entries.length} / {sortedEntries.length}</span>
      <button type="button" className="icon" title="关闭筛选" aria-label="关闭筛选" onClick={resetFilter}><X size={14} /></button>
    </div>}
    <div ref={dropList} data-file-directory={!dir.pending && dir.data?.path !== "此电脑" ? dir.data?.path : undefined}
      className={"file-list" + (dropHover ? " drop-target" : "")} data-drop-hint={dropHover ? "松开以上传" : undefined} tabIndex={enabled ? 0 : undefined}
      aria-label={remote ? "远端文件列表" : "本地文件列表"}
      aria-keyshortcuts={"ArrowUp ArrowDown Backspace Shift+F10" + (remote ? " " + (isMac ? "Meta+V" : "Control+V") : "")}
      onKeyDown={(event) => {
        if (pasteFiles && selectionModifier(event) && !event.altKey && !event.shiftKey
          && !event.nativeEvent.isComposing && event.key.toLowerCase() === "v") {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) pasteFiles();
          return;
        }
        if (event.key === "Backspace" && parent && !dir.pending && !event.nativeEvent.isComposing && !selectionModifier(event) && !event.altKey) {
          event.preventDefault();
          go(parent);
          event.currentTarget.focus();
          return;
        }
        if (event.target === event.currentTarget && (event.key === "ArrowDown" || event.key === "ArrowUp") && visibleEntries.length) {
          event.preventDefault();
          const index = event.key === "ArrowDown" ? 0 : visibleEntries.length - 1;
          const entry = visibleEntries[index];
          dropList.current?.querySelectorAll<HTMLButtonElement>("[data-file-name] > .file-name")[index]?.focus();
          select(entry.name, false, false);
          return;
        }
        if (event.target !== event.currentTarget || !dir.data || dir.pending
          || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setContext({ name: "", x: bounds.left + 10, y: bounds.top + 26 });
      }} onPointerDown={startGesture} onClick={(event) => {
      const target = event.target;
      if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest(".file-row, button")) return;
      setSelection(undefined);
      setContext(undefined);
    }} onPaste={(event) => {
      if (!pasteFiles) return;
      event.preventDefault();
      pasteFiles();
    }} onDragOver={(event) => {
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
      if (!hasDesktop && dropFiles) {
        const destination = dropDirectory(event.clientX, event.clientY);
        if (destination) dropFiles(Array.from(event.dataTransfer.files, (file) => ({ name: file.name, file })), destination);
      }
    }} onContextMenu={(event) => {
      event.preventDefault();
      if (dir.data && !dir.pending) setContext({ name: "", x: event.clientX, y: event.clientY });
    }}>
      <div className="file-columns">
        {([["name", "名称"], ["bytes", "大小"], ["modified", "修改时间"], ["type", "类型"]] as const).filter(([key]) => key === "name" || columns.includes(key)).map(([key, label]) =>
          <button key={key} className={"file-sort file-" + key} aria-label={label + (sort.column === key ? (sort.descending ? "，降序" : "，升序") : "")}
            onClick={() => setSort({ column: key, descending: sort.column === key && !sort.descending })}>
            <span>{label}{sort.column === key && (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</span>
          </button>)}
        <span /><span />
      </div>
      {selectionBox && <div className="file-selection-box" style={selectionBox} aria-hidden="true" />}
      {parent && <div className="file-row" data-file-directory={parentDestination}>
        <button type="button" className="file-name file-parent"
          title={parentDestination ? "返回上一级 · 拖到这里可移出当前目录" : "返回上一级"}
          aria-label="返回上一级" disabled={dir.pending} onClick={(event) => { if (event.detail < 2) go(parent); }}>
          <FolderIcon /><span>..</span>
        </button>
      </div>}
      <ActionMenu label="目录操作" contextOnly context={context?.name === "" ? context : undefined}
        onDismiss={() => setContext((current) => current?.name === "" ? undefined : current)} items={[
          { label: "新建文件", disabled: manageDisabled, action: () => manage("createFile") },
          { label: "新建文件夹", disabled: manageDisabled, action: () => manage("create") },
          { label: "刷新目录", separated: true, action: () => dir.refresh(true) },
        ]} />
      {dir.error && <p className="inline-error" role="alert">{dir.error}</p>}
      {!dir.error && (dir.navigating || (!entries.length && dir.pending) ? <RowSkeleton label="正在读取目录" /> : !entries.length && <div className="inline-empty">
        <FolderOpen size={22} /><span>{!enabled ? "等待 SSH 连接" : !hasDesktop ? "桌面应用中可浏览文件" : sortedEntries.length ? "没有匹配项" : "此目录为空"}</span>
        {sortedEntries.length ? <button type="button" className="pill" onClick={resetFilter}>清除筛选</button> : dir.data && <button type="button" className="pill" disabled={manageDisabled} onClick={() => manage("create")}>新建文件夹</button>}
      </div>)}
      {visibleEntries.map((entry) => <div className={"file-row" + (selected?.names.has(entry.name) ? " selected" : "")} key={entry.name}
        data-hidden-file={entry.name.startsWith(".") || undefined} data-file-name={entry.name} data-file-directory={entry.dir && dir.data && !dir.pending
          ? dir.data.path === "此电脑" ? entry.name : childPath(dir.data.path, entry.name, remote) : undefined}
        onClick={(event) => selectRow(event, entry)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!selected?.names.has(entry.name)) setSelection({ scope, names: new Set([entry.name]), anchor: entry.name });
          setContext({ name: entry.name, x: event.clientX, y: event.clientY });
        }}>
        <button type="button" className="file-name" title={entry.name}
          aria-pressed={selected?.names.has(entry.name) ?? false} aria-keyshortcuts="Enter F2 Delete Shift+F10"
          onDoubleClick={(event) => { if (!event.shiftKey && !selectionModifier(event)) openEntry(entry); }}
          onKeyDown={(event) => fileKey(event, entry)}>
          {entry.dir ? <FolderIcon /> : /\.(sh|bash|zsh|fish|ps1|bat|cmd|py|rb|pl)$/i.test(entry.name) ? <FileCode2 size={15} className="file-script" />
            : /\.(log|out|txt|md)$/i.test(entry.name) ? <FileText size={15} className="file-text" />
            : /\.(conf|cfg|ya?ml|json|toml|ini|env)(\.|$)/i.test(entry.name) || entry.name === "Dockerfile"
              ? <FileCode2 size={15} className="file-config" /> : /\.(zip|tar|gz|xz|bz2|7z|rar|zst)$/i.test(entry.name)
                ? <Archive size={15} className="file-archive" /> : <File size={15} className="file-generic" />}
          <span>{entry.name}</span>
        </button>
        {columns.includes("bytes") && <span className="mono file-bytes">{entry.bytes !== null ? bytes(entry.bytes) : "—"}</span>}
        {columns.includes("modified") && <time className="mono file-modified" title={entry.modified == null ? undefined : dateFormat.format(entry.modified * 1000)}>{entry.modified == null ? "—" : dateFormat.format(entry.modified * 1000)}</time>}
        {columns.includes("type") && <span className="file-type" title={fileType(entry)}>{fileType(entry)}</span>}
        {dir.data?.path !== "此电脑" ? <button className="icon file-transfer" type="button" disabled={busy} title={remote ? "下载到…" : "上传到远端目录"} aria-label={(remote ? "下载 " : "上传 ") + entry.name} onClick={() => transfer(groupFor(entry))}>
          {remote ? <ArrowDownToLine size={15} /> : <ArrowUpFromLine size={15} />}
        </button> : <span />}
        <ActionMenu disabled={dir.data?.path === "此电脑"} label={entry.name + " 操作"} context={context?.name === entry.name ? context : undefined}
          onDismiss={() => setContext((current) => current?.name === entry.name ? undefined : current)} items={[
          ...(remote && !entry.dir ? [{ label: "在线编辑", disabled: manageDisabled, action: () => manage("edit", [entry]) }] : []),
          { label: remote ? "下载" : "上传", disabled: busy, action: () => transfer(groupFor(entry)) },
          { label: "批量重命名", disabled: manageDisabled, action: () => inspect("批量重命名", groupFor(entry)) },
          ...(entry.dir ? [{ label: "目录大小", disabled: manageDisabled, action: () => inspect("目录大小", [entry]) }] : []),
          { label: "比较同名文件", disabled: !peer || manageDisabled, action: () => inspect("比较同名文件", groupFor(entry)) },
          { label: "重命名", shortcut: "F2", disabled: manageDisabled, action: () => manage("rename", [entry]) },
          ...(remote || !isWindows ? [{ label: "权限", disabled: manageDisabled, action: () => manage("permissions", [entry]) }] : []),
          { label: "删除", shortcut: "Delete", separated: true, danger: true, disabled: manageDisabled, action: () => manage("delete", groupFor(entry)) },
        ]} />
      </div>)}
      {!dir.navigating && entries.length > pageSize && <button className="pill file-more" type="button"
        onClick={() => setPageSize((size) => size + 150)}>显示更多 · {entries.length - pageSize} 项</button>}
    </div>
    {dragPreview && createPortal(<div className="file-drag-preview" aria-hidden="true"
      style={{ left: Math.max(8, Math.min(dragPreview.x + 14, window.innerWidth - 230)),
        top: Math.max(8, Math.min(dragPreview.y + 16, window.innerHeight - 58)) }}>
      {remote ? <ArrowDownToLine size={16} /> : <ArrowUpFromLine size={16} />}
      <div><strong>{dragPreview.label}</strong>
        {dragPreview.directory && <span>{dragPreview.move ? "移动到 " : remote ? "下载到 " : "上传到 "}{dragPreview.directory}</span>}
      </div>
    </div>, document.body)}
  </section>;
}
