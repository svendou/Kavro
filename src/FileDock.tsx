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

const loadEditor = () => import("./FileEditor");
const FileEditor = lazy(() => loadEditor().then(({ FileEditor }) => ({ default: FileEditor })));

type LocalFile = { name: string; localDir: string };
type DroppedEntry = { name: string; file: File } | LocalFile;
type Transfer = { session: string; localDir: string; remoteDir: string; name: string; upload: boolean; regular?: boolean; size?: number; file?: File };
type TransferConflict = { server: string; name: string; directory: string; upload: boolean; folder: boolean; resolve: (overwrite: boolean) => void };
type TransferResult = { text: string; error?: boolean; path?: string };
type TransferOutcome = TransferResult & { at: number };
type TransferBatch = {
  server: string; states?: string[]; files: string[]; token?: string; name: string; upload: boolean; progress?: Progress; rate?: number; eta?: number;
  completed: number; total?: number; conflict?: TransferConflict; cancelling?: boolean;
};
type TransferRecord = {
  id: string; server: string; name: string; upload: boolean; summary: string; at: number; error?: boolean; retry?: QueuedTransfer;
};
type QueuedTransfer = {
  id: string; key: string; server: string; name: string; upload: boolean; targets: Transfer[];
};

export type DockMode = "collapsed" | "split" | "full";
type DirectoryState = {
  data?: Directory; pending: boolean; navigating: boolean; refreshed: boolean; error?: string;
  navigate: (path: string) => void; refresh: (manual?: boolean) => void;
};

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

type FileChange = { action: "create" | "createFile" | "rename" | "delete"; name: string; next?: string };
type FileAction = (action: FileChange["action"] | "edit" | "permissions", entries?: Entry[]) => void;
type FileDrag = { source: string; session: string | null; names: string[] };
type SelectionBox = { left: number; top: number; width: number; height: number };
type FileDragPreview = { x: number; y: number; label: string; directory?: string; move?: boolean };
const selectionModifier = (event: { ctrlKey: boolean; metaKey: boolean }) => isMac ? event.metaKey : event.ctrlKey;
function childPath(base: string, entry: string, remote: boolean) {
  const separator = !remote && base.includes("\\") ? "\\" : "/";
  return base.endsWith(separator) ? base + entry : base + separator + entry;
}
function filePathParts(path: string, windows: boolean) {
  if (!path) return [];
  if (path === "此电脑") return [{ name: path, path }];
  const separator = windows ? "\\" : "/";
  const normalized = windows ? path.replaceAll("/", separator) : path;
  const root = windows
    ? normalized.match(/^(?:\\\\\?\\UNC\\[^\\]+\\[^\\]+|\\\\(?:\?\\)?[^\\]+\\[^\\]+|(?:\\\\\?\\)?[A-Za-z]:)\\?/i)?.[0] ?? ""
    : normalized.startsWith("/") ? "/" : "";
  let parent = root;
  const parts = root ? [{ name: root.length === 3 && root[1] === ":" ? root.slice(0, 2) : root, path: root }] : [];
  for (const name of normalized.slice(root.length).split(separator).filter(Boolean)) {
    parent += (parent && !parent.endsWith(separator) ? separator : "") + name;
    parts.push({ name, path: parent });
  }
  return parts;
}
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const fileType = (entry: Entry) => entry.dir ? "文件夹" : entry.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? "文件";

function FileBrowser({ peer, bookmarkHost, remote, serverName, session, enabled, dir, busy, transfer, transferDrop, manual, actions, manage, columns, hiddenFiles, openFile, dropFiles, pasteFiles, browse, operationBusy }: {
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
      {remote && serverName ? <span className="file-server" title={serverName} aria-label={"远端服务器 " + serverName}>
        <i className="status-dot connected" aria-hidden="true" />{serverName}</span> : <span>{remote ? "远端" : "本地"}</span>}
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
  const conflictKey = selectedConflict;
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
        for (let start = 0; start < targets.length; start += 128) {
          check();
          const group = targets.slice(start, start + 128);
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
          states.onmessage = ([i, status]) => setStateAt(start + i, status);
          const errors = await request<(string | null)[]>("upload_batch", {
            id: session, localDir, remoteDir, names: group.map(t => t.name), token, progress, states,
          }).finally(() => { states.onmessage = () => undefined; progress.onmessage = () => undefined; });
          group.forEach((item, i) => {
            if (errors[i] === null) { transferredFiles++; statuses[start+i] = "已完成"; }
            else {
              const reason = errors[i];
              if (reason === "KAVRO_TARGET_EXISTS" || reason === "KAVRO_DIRECTORY") failed.push(item);
              else { failures.set(start+i, reason || "上传失败"); statuses[start+i] = "失败"; }
            }
          });
          pending = [...failed, ...targets.slice(start + group.length)];
          const completed = transferredFiles;
          updateBatch(key, batch => ({ ...batch, completed, eta: undefined, rate: undefined }));
          check();
        }
      }
      for (const entry of pending) {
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
          let lastSample = { time: performance.now(), copied: 0 };
          progress.onmessage = (value) => {
            currentFiles = Math.max(currentFiles, value.completedFiles);
            latest = value;
            if (progressTimer !== undefined) return;
            progressTimer = window.setTimeout(() => {
              progressTimer = undefined;
              if (!latest) return;
              const time = performance.now();
              const rate = Math.max(0, (latest.transferredBytes - lastSample.copied) * 1000 / Math.max(time - lastSample.time, 1));
              lastSample = { time, copied: latest.transferredBytes };
              updateBatch(key, (batch) => batch.token === token ? { ...batch, progress: latest, rate } : batch);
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
          }
        }
        try {
        let report: Report;
        try {
          report = await send(false);
        } catch (error) {
          const failure = message(error);
          const folder = failure === "KAVRO_DIRECTORY_EXISTS";
          if (!folder && failure !== "KAVRO_TARGET_EXISTS") throw error;
          check();
          task.token = undefined;
          const overwrite = await new Promise<boolean>((resolve) => {
            const conflict = { server, name: target.name, directory: target.upload ? target.remoteDir : target.localDir, upload: target.upload, folder, resolve };
            task.conflict = conflict;
            updateBatch(key, (batch) => ({ ...batch, token: undefined, conflict, progress: undefined, rate: undefined }));
          });
          task.conflict = undefined;
          check();
          if (!overwrite) { skipped++; setStateAt(index, "已跳过"); continue; }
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
      if (failures.size) throw new Error(failures.size + " 项失败，请查看传输记录");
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
  function finishConflict(overwrite: boolean) {
    conflict?.resolve(overwrite);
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
    task.conflict?.resolve(false);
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
    {conflict && <Modal title={conflict.folder ? "确认合并文件夹" : "确认替换"} dismiss={() => finishConflict(false)}>
      <div className="dialog-content file-conflict">
        <p>{conflict.server} · {conflict.upload ? "远端" : "本地"}目录中已存在「{conflict.name}」。{conflict.folder ? "合并将覆盖目标中的同名文件，并保留其他文件。" : "要替换现有项目吗？"}</p>
        <code>{conflict.directory}</code>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={() => finishConflict(false)}>跳过</button>
        <button type="button" className="pill danger" onClick={() => finishConflict(true)}>{conflict.folder ? "合并并继续" : "替换"}</button>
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
      const activeEntries = Array.from(batches.entries());
      const activeTotal = activeEntries.reduce((n, [, b]) => n + b.files.filter((_,i) => !["已完成","已跳过","失败"].includes(b.states?.[i] ?? "")).length, 0) + queued.reduce((n, j) => n + j.targets.length, 0);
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
              传输记录 <span className="mono">{history.length}</span>
            </button>
          </div>
          <div className="transfer-popover-list">
            {popoverTab === "active" ? (activeTotal ? <>
              {activeEntries.map(([key, batch]) => {
                const pct = batch.progress?.total
                  ? Math.min(100, Math.round((batch.progress.copied / batch.progress.total) * 100))
                  : batch.total ? Math.min(100, Math.round((batch.completed / batch.total) * 100)) : 0;
                return <div key={key} className="transfer-item">
                  <div className="transfer-item-head">
                    <span className={"transfer-dir " + (batch.upload ? "upload" : "download")} aria-hidden="true">
                      {batch.upload ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                    </span>
                    <strong title={batch.name}>{batch.files.length > 1 ? batch.files.length + " 项" : batch.name}</strong>
                    <span className="transfer-server-tag">{batch.server}</span>
                  </div>
                  <progress max={100} value={batch.total || batch.progress?.total ? pct : undefined} />
                  {batch.files.map((name, i) => <div className="transfer-item-head" key={i}>
                    <strong title={name}>{name}</strong>
                    <span className="muted">{flow.paused && batch.states?.[i] === "传输中" ? "已暂停" : batch.states?.[i] ?? "等待"}</span>
                  </div>)}
                  <div className="transfer-item-meta">
                    <span className="mono">
                      {batch.total === undefined ? "已传 " + (batch.completed + (batch.progress?.completedFiles ?? 0)) + " 个文件" : pct + "%"}{batch.total ? ` · ${batch.completed}/${batch.total}` : ""}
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
            : (history.length ? history.map((item) => <div key={item.id} className="transfer-item done">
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
              </div>) : <p className="transfer-empty muted">暂无已完成传输记录</p>)}
          </div>
        </div>}
      </div>;
    })(), queueTarget)}
  </section>;
}
