import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Dispatch, FormEvent, MouseEvent, ReactNode, SetStateAction } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ChevronDown, ChevronRight, FileCode2, FilePlus2, FolderPlus, ListPlus, PanelLeft, Play, Plus, Search, Star, Zap } from "lucide-react";
import { hasDesktop, id, message, moveItem, request } from "./data";
import { updateConfig } from "./settings";
import { ActionMenu, EmptyCard, folderDrop, FolderIcon, folderPlacement, IconButton, menuKeyPosition, Modal, moveByPointer, SelectField } from "./ui";
import { commandParameters, isParameterName, renderCommand } from "./commandParameters";
import { folderTree } from "./folders";
import type { Folder, MoveFolder } from "./folders";

import { detectScriptType, normalizeScript, scriptFilename, scriptInterpreter, scriptTypes, stagedScriptFilename } from "./scriptType";
import type { ScriptEditorHandle } from "./ScriptEditor";

const ScriptEditor = lazy(() => import("./ScriptEditor").then(({ ScriptEditor }) => ({ default: ScriptEditor })));
const maxScriptBytes = 1024 * 1024;
import type { ScriptType } from "./scriptType";

export type ShortcutCreation = "command" | "script" | "folder";
type Command = {
  id: string; name: string; text: string; scriptType?: ScriptType; autoScriptType?: boolean; folder?: string;
  favorite?: boolean; order?: number; favoriteOrder?: number;
};
type ShortcutDraft = Omit<Command, "scriptType"> & { scriptType?: ScriptType | "auto" };
const scriptTypeOptions = [{ value: "auto", label: "自动识别" }, ...scriptTypes] as const;
function canRun(type?: ScriptType) {
  return type === undefined || Boolean(scriptInterpreter(type));
}
function usesParameters(type?: ScriptType) {
  return type === undefined || type === "sh" || type === "bash";
}
const commandPrefix = "kavro-command:";
const commandDragType = "application/x-kavro-command";
const favoriteDragType = "application/x-kavro-favorite";
const folderPrefix = "kavro-command-folder:";
const folderDragType = "application/x-kavro-command-folder";
function readItems<T>(prefix: string) {
  return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
    try {
      const item = JSON.parse(localStorage.getItem(key) ?? "null");
      return item && typeof item.id === "string" && typeof item.name === "string" ? [item as T] : [];
    } catch { return []; }
  }).sort((a, b) => (a as { name: string }).name.localeCompare((b as { name: string }).name));
}
export function shortcutSuggestions() {
  return readItems<Command>(commandPrefix).filter((command) => command.favorite && !command.scriptType && typeof command.text === "string"
    && /^[ -~]{2,512}$/.test(command.text) && !commandParameters(command.text).length).map((command) => command.text.trim());
}
export function runnableShortcuts() {
  return readItems<Command>(commandPrefix).filter((item) => scriptInterpreter(item.scriptType) && typeof item.text === "string")
    .map(({ id, name, scriptType }) => ({ id, name: scriptFilename(name, scriptType!) }));
}
const announce = () => window.dispatchEvent(new Event("kavro-commands"));

export function QuickCommands({ connected, insert, collection, collapse, openLibrary, header, clickAction, create, onCreateHandled, folderExpansion, dark, scriptConnected, runScript, scriptRequest, onScriptHandled }: {
  connected: boolean; clickAction: "paste" | "execute"; insert: (text: string, execute?: boolean) => void; collection?: "commands" | "scripts"; collapse?: () => void; openLibrary?: () => void; header?: ReactNode;
  create?: ShortcutCreation; onCreateHandled?: () => void;
  dark: boolean; scriptConnected: boolean; runScript: (name: string, source: string, interpreter: "sh" | "bash" | "python3", execute: boolean) => Promise<void>;
  scriptRequest?: string; onScriptHandled?: () => void;
  folderExpansion?: { expanded: Record<string, boolean>; setExpanded: Dispatch<SetStateAction<Record<string, boolean>>> };
}) {
  const favorites = collection !== undefined;
  const [commands, setCommands] = useState(() => readItems<Command>(commandPrefix).filter((cmd) => typeof cmd.text === "string"));
  const [folders, setFolders] = useState(() => readItems<Folder>(folderPrefix));
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<ShortcutDraft>();
  const [scriptName, setScriptName] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [importedName, setImportedName] = useState("");
  const scriptEditor = useRef<ScriptEditorHandle | null>(null);
  const scriptFile = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLDivElement>(null);
  const importVersion = useRef(0);
  const [importing, setImporting] = useState(false);
  const [dropHover, setDropHover] = useState(false);
  const [running, setRunning] = useState(false);
  const runningNow = useRef(false);
  const detectedType = detectScriptType(importedName || scriptName, scriptText);
  const commandText = useRef<HTMLTextAreaElement>(null);
  const [context, setContext] = useState<{ kind: "list" | "folder" | "command"; id?: string; x: number; y: number; opener?: HTMLButtonElement }>();
  const [editingFolder, setEditingFolder] = useState("");
  const [folderEdit, setFolderEdit] = useState<Folder>();
  const [remove, setRemove] = useState<{ command?: Command; folder?: Folder }>();
  const [parameters, setParameters] = useState<Command>();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    function sync(event: Event) {
      if (event instanceof StorageEvent && event.key && !event.key.startsWith(commandPrefix) && !event.key.startsWith(folderPrefix)) return;
      setCommands(readItems<Command>(commandPrefix).filter((cmd) => typeof cmd.text === "string"));
      setFolders(readItems<Folder>(folderPrefix));
    }
    for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.addEventListener(event, sync);
    return () => {
      for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.removeEventListener(event, sync);
    };
  }, []);

  function edit(command?: Command, folder?: string, scriptType?: "auto") {
    setError("");
    setEditingFolder(command?.folder ?? folder ?? "");
    importVersion.current++;
    setImporting(false);
    setDropHover(false);
    setImportedName("");
    setScriptName(command?.name ?? "");
    setScriptText(normalizeScript(command?.text ?? ""));
    setEditing(command ? { ...command, scriptType: command.autoScriptType ? "auto" : command.scriptType }
      : { id: id(), name: "", text: "", folder, scriptType, favorite: favorites });
  }
  function editFolder(folder?: Folder, parent?: string) {
    setError("");
    setFolderEdit(folder ?? { id: id(), name: "", parent });
  }
  useEffect(() => {
    if (!create) return;
    if (create === "folder") editFolder();
    else edit(undefined, undefined, create === "script" ? "auto" : undefined);
    onCreateHandled?.();
  }, [create, onCreateHandled]);

  function showContext(event: MouseEvent<HTMLElement>, kind: NonNullable<typeof context>["kind"], id?: string) {
    if (event.target instanceof Element && event.target.closest("dialog, input, textarea")) return;
    event.preventDefault();
    event.stopPropagation();
    const opener = kind === "folder" ? event.currentTarget.querySelector<HTMLButtonElement>(".group-row") ?? undefined : undefined;
    setContext({ kind, id, x: event.clientX, y: event.clientY, opener });
  }

  async function importScript(name: string, read: () => Promise<string>) {
    const revision = ++importVersion.current;
    setError("");
    setImporting(true);
    try {
      const text = normalizeScript(await read());
      if (revision !== importVersion.current) return;
      if (text.includes("\0") || new TextEncoder().encode(text).length > maxScriptBytes) throw new Error("请选择不超过 1 MiB 的 UTF-8 文本文件");
      setImportedName(name);
      setScriptName((current) => current.trim() ? current : name);
      setScriptText(text);
    } catch (failure) {
      if (revision === importVersion.current) setError(message(failure));
    } finally {
      if (revision === importVersion.current) setImporting(false);
    }
  }
  function importLocalFile(file?: File) {
    if (!file) return;
    void importScript(file.name, async () => {
      if (file.size > maxScriptBytes) throw new Error("请选择不超过 1 MiB 的 UTF-8 文本文件");
      const bytes = await file.arrayBuffer();
      try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error("脚本文件需要使用 UTF-8 编码"); }
    });
  }
  const scriptEditing = Boolean(editing?.scriptType);
  useEffect(() => {
    if (!scriptEditing || !hasDesktop || !/Windows/i.test(navigator.userAgent)) return;
    let current = true;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!current) return;
      if (payload.type === "leave") { setDropHover(false); return; }
      const bounds = dropZone.current?.getBoundingClientRect();
      const { x, y } = payload.position.toLogical(window.devicePixelRatio);
      const inside = bounds && x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
      setDropHover(Boolean(inside) && payload.type !== "drop");
      if (inside && payload.type === "drop") {
        const [path] = payload.paths;
        if (path && payload.paths.length === 1) {
          void importScript(path.split(/[\\/]/).at(-1) ?? "", () => request<string>("read_shortcut_script", { path }));
        } else setError("每次导入一个脚本文件");
      }
    });
    return () => {
      current = false;
      void listener.then((unlisten) => unlisten(), () => undefined);
    };
  }, [scriptEditing]);
  function closeEdit() {
    importVersion.current++;
    setEditing(undefined);
  }
  function insertParameter() {
    if (editing?.scriptType) { scriptEditor.current?.insertParameter(); return; }
    const text = commandText.current;
    if (!text) return;
    const { selectionStart: start, selectionEnd: end, value } = text;
    const selection = value.slice(start, end);
    const validName = isParameterName(selection);
    const name = validName ? selection : "参数名";
    const insertion = "{{" + name + "}}";
    const replaceEnd = validName ? end : start;
    if (value.length - (replaceEnd - start) + insertion.length > text.maxLength) {
      setError("命令最多可输入 " + text.maxLength + " 个字符");
      return;
    }
    setError("");
    text.setRangeText(insertion, start, replaceEnd, "end");
    text.focus();
    text.setSelectionRange(start + 2, start + 2 + name.length);
  }

  function store(command: Command) {
    updateConfig({ [commandPrefix + command.id]: command });
    announce();
  }
  function moveCommand(commandId: string, folder?: string, target?: string) {
    const available = readItems<Command>(commandPrefix).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
    const item = available.find((command) => command.id === commandId);
    if (!item || item.id === target || (!target && item.folder === folder)) return;
    const siblings = available.filter((command) => command.folder === folder && command.id !== commandId);
    const reordered = target && item.folder === folder
      ? moveItem(available.filter((command) => command.folder === folder), commandId, target) : undefined;
    const position = target ? siblings.findIndex((command) => command.id === target) : -1;
    siblings.splice(position < 0 ? siblings.length : position, 0, { ...item, folder });
    updateConfig(Object.fromEntries((reordered ?? siblings).map((command, order) => [commandPrefix + command.id, { ...command, order }])));
    announce();
  }

  function reorderFavorites(commandId: string, target: string) {
    const current = readItems<Command>(commandPrefix).filter((command) => command.favorite)
      .sort((a, b) => (a.favoriteOrder ?? Infinity) - (b.favoriteOrder ?? Infinity));
    const order = moveItem(current, commandId, target);
    if (!order) return;
    updateConfig(Object.fromEntries(order.map((command, favoriteOrder) => [commandPrefix + command.id, { ...command, favoriteOrder }])));
    announce();
  }

  function saveCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || importing) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const text = editing.scriptType ? normalizeScript(scriptText) : normalizeScript(String(data.get("text") ?? "")).trimEnd();
    const folder = editingFolder || undefined;
    if (!name || !text.trim() || /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/.test(text)) {
      setError("请输入名称和有效的命令或脚本。");
      return;
    }
    const scriptType = editing.scriptType === "auto" ? detectedType : editing.scriptType;
    const filename = scriptType ? scriptFilename(name, scriptType) : name;
    if (scriptType && (/[\\/]/.test(filename) || new TextEncoder().encode(filename).length > 200 || new TextEncoder().encode(text).length > maxScriptBytes)) {
      setError("请使用有效的文件名和不超过 1 MiB 的脚本文本");
      return;
    }
    store({ ...editing, name: filename, text, folder, scriptType, autoScriptType: editing.scriptType === "auto" || undefined,
      favorite: data.has("favorite") });
    if (folder) folderExpansion?.setExpanded((value) => ({ ...value, [folder]: true }));
    setEditing(undefined);
  }
  function saveFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!folderEdit) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    const tree = folderTree(readItems<Folder>(folderPrefix));
    if (folderEdit.parent && !tree.byId.has(folderEdit.parent)) {
      setError("上级文件夹已移除");
      return;
    }
    if (tree.children(folderEdit.parent).some((folder) => folder.id !== folderEdit.id && folder.name === name)) {
      setError("当前层级已有同名文件夹");
      return;
    }
    updateConfig({ [folderPrefix + folderEdit.id]: { ...folderEdit, name } });
    announce();
    const parent = folderEdit.parent;
    if (parent) folderExpansion?.setExpanded((current) => ({ ...current, [parent]: true }));
    setFolderEdit(undefined);
  }
  const moveFolder: MoveFolder = (source, target, placement) => {
    const changes = folderTree(readItems<Folder>(folderPrefix)).moveFolder(source, target, placement);
    if (!changes?.length) return;
    updateConfig(Object.fromEntries(changes.map((folder) => [folderPrefix + folder.id, folder])));
    announce();
  };
  function confirmDelete() {
    if (remove?.command) updateConfig({}, [commandPrefix + remove.command.id]);
    if (remove?.folder) {
      const removed = remove.folder;
      const tree = folderTree(readItems<Folder>(folderPrefix));
      const parent = tree.parents.get(removed.id);
      const orphaned = readItems<Command>(commandPrefix).filter((command) => command.folder === removed.id);
      const names = new Set(tree.children(parent).filter((folder) => folder.id !== removed.id).map((folder) => folder.name));
      const promoted = tree.children(removed.id).map((folder) => {
        let name = folder.name;
        for (let suffix = 2; names.has(name); suffix++) name = folder.name + " (" + suffix + ")";
        names.add(name);
        return [folderPrefix + folder.id, { ...folder, parent, name, order: undefined }];
      });
      updateConfig({
        ...Object.fromEntries(orphaned.map((command) => [commandPrefix + command.id, { ...command, folder: parent }])),
        ...Object.fromEntries(promoted),
      }, [folderPrefix + removed.id]);
    }
    announce();
    setRemove(undefined);
  }
  function preview(command: Command) {
    setError("");
    setCopied(false);
    setParameters(command);
  }
  function open(command: Command, execute = clickAction === "execute") {
    if (command.scriptType || !connected || commandParameters(command.text).length) {
      preview(command);
      return;
    }
    setError("");
    insert(renderCommand(command.text, {}), execute);
  }
  useEffect(() => {
    if (!scriptRequest) return;
    const script = commands.find((item) => item.id === scriptRequest && scriptInterpreter(item.scriptType));
    if (script) preview(script);
    onScriptHandled?.();
  }, [commands, scriptRequest, onScriptHandled]);

  async function fill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parameters || !connected || runningNow.current || !canRun(parameters.scriptType)) return;
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    try {
      const button = (event.nativeEvent as SubmitEvent).submitter;
      const execute = button instanceof HTMLButtonElement && button.value === "execute";
      const type = parameters.scriptType;
      const text = usesParameters(type) ? renderCommand(parameters.text, data) : parameters.text;
      const interpreter = scriptInterpreter(type);
      if (interpreter) {
        if (!scriptConnected) return;
        runningNow.current = true;
        setRunning(true);
        setError("");
        await runScript(stagedScriptFilename(parameters.name, interpreter), normalizeScript(text), interpreter, execute);
      } else insert(text, execute);
      setParameters(undefined);
    } catch (failure) { setError(message(failure)); }
    finally {
      runningNow.current = false;
      setRunning(false);
    }
  }

  function row(command: Command) {
    const count = usesParameters(command.scriptType) ? commandParameters(command.text).length : 0;
    const dragType = favorites ? favoriteDragType : commandDragType;
    return <div key={command.id} className="command-row"
      onContextMenu={(event) => showContext(event, "command", command.id)}
      {...folderDrop(dragType, (id) => favorites ? reorderFavorites(id, command.id) : moveCommand(id, command.folder, command.id))}>
      <button type="button" className="command-open"
        {...moveByPointer(dragType, command.id)} onClick={() => open(command)} title={command.name}>
        {command.scriptType ? <FileCode2 size={14} /> : <Zap size={14} />}<span><strong>{command.name}</strong></span>
      </button>
      {count > 0 && <span className="command-count" title={count + " 个参数"}>{count} 参数</span>}
      {!command.scriptType && count === 0 && connected && <IconButton label={clickAction === "execute" ? "填入终端" : "执行 " + command.name}
        onClick={() => open(command, clickAction !== "execute")}><Play size={13} /></IconButton>}
      <IconButton label={command.favorite ? "取消收藏" : "收藏"} active={!!command.favorite}
        onClick={() => store({ ...command, favorite: !command.favorite })}><Star size={15} fill={command.favorite ? "currentColor" : "none"} /></IconButton>
      <ActionMenu label={command.name + " 操作"} context={context?.kind === "command" && context.id === command.id ? context : undefined}
        onDismiss={() => setContext((current) => current?.kind === "command" && current.id === command.id ? undefined : current)} items={[
        { label: "编辑", action: () => edit(command) },
        { label: "预览", action: () => preview(command) },
        { label: "删除", danger: true, action: () => setRemove({ command }) },
      ]} />
    </div>;
  }
  const query = filter.trim().toLocaleLowerCase();
  const matching = commands.filter(({ name, text }) => name.toLocaleLowerCase().includes(query) || text.toLocaleLowerCase().includes(query))
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const tree = folderTree(folders);
  const matchingGroups = new Set(matching.map((command) => command.folder));
  const visibleFolders = new Set<string>();
  for (const folder of folders) {
    if (!query || matchingGroups.has(folder.id) || tree.label(folder.id).toLocaleLowerCase().includes(query)) {
      for (const ancestor of tree.lineage(folder.id)) visibleFolders.add(ancestor.id);
    }
  }
  const favoriteItems = commands.filter((command) => command.favorite && Boolean(command.scriptType) === (collection === "scripts"))
    .sort((a, b) => (a.favoriteOrder ?? Infinity) - (b.favoriteOrder ?? Infinity));
  const empty = favorites ? !favoriteItems.length : !folders.length && !commands.length;
  const draftType = editing?.scriptType === "auto" ? detectedType : editing?.scriptType;
  const filename = draftType ? scriptFilename(scriptName, draftType) : scriptName.trim();
  const suffix = filename.startsWith(scriptName.trim()) ? filename.slice(scriptName.trim().length) : "";
  let parameterNames: string[] = [];
  if (parameters && usesParameters(parameters.scriptType)) {
    try { parameterNames = commandParameters(parameters.text); } catch { /* Show the validation error in the dialog. */ }
  }

  function folderRow(folder: Folder) {
    if (!visibleFolders.has(folder.id)) return null;
    const expanded = Boolean(query) || folderExpansion?.expanded[folder.id] === true;
    const children = matching.filter((command) => command.folder === folder.id);
    const subfolders = tree.children(folder.id);
    return <section className="command-group" key={folder.id}>
          <div className="asset-folder" onContextMenu={(event) => showContext(event, "folder", folder.id)}
            {...folderDrop(commandDragType, (id) => moveCommand(id, folder.id),
              folderPlacement(folderDragType, tree, folder.id, moveFolder))}>
            <button className="group-row" type="button" aria-expanded={expanded} {...moveByPointer(folderDragType, folder.id)}
              aria-keyshortcuts="Shift+F10" title={folder.name + " · 右键操作"} onKeyDown={(event) => {
                const position = menuKeyPosition(event);
                if (position) setContext({ ...position, kind: "folder", id: folder.id });
              }} onClick={() => {
                setContext(undefined);
                folderExpansion?.setExpanded((state) => ({ ...state, [folder.id]: !state[folder.id] }));
              }}>
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <FolderIcon /><span className="group-name">{folder.name}</span>
            </button>
            <ActionMenu label={folder.name + " 操作"} contextOnly context={context?.kind === "folder" && context.id === folder.id ? context : undefined}
              restoreFocus={() => context?.opener?.focus()}
              onDismiss={() => setContext((current) => current?.kind === "folder" && current.id === folder.id ? undefined : current)} items={[
              { label: "新建快捷指令", action: () => edit(undefined, folder.id) },
              { label: "新建脚本", action: () => edit(undefined, folder.id, "auto") },
              { label: "新建子文件夹", action: () => editFolder(undefined, folder.id) },
              { label: "重命名文件夹", action: () => editFolder(folder) },
              { label: "删除文件夹", danger: true, action: () => setRemove({ folder }) },
            ]} />
          </div>
          {expanded && (children.length > 0 || subfolders.length > 0) && <div className="folder-children">
            {children.map(row)}{subfolders.map(folderRow)}
          </div>}
        </section>;
  }
  return <section className={favorites ? "favorite-commands" : "island assets command-library"}
    aria-label={collection === "scripts" ? "收藏脚本" : favorites ? "收藏的快捷指令" : "快捷指令"}
    onContextMenu={(event) => { if (!favorites) showContext(event, "list"); }}>
    {favorites && <header className="docker-tabs docker-toolbar">
      {header}
      {collection === "commands" && <div className="panel-actions">
        <IconButton label="新建收藏快捷指令" onClick={() => edit()}><Plus size={16} /></IconButton>
      </div>}
    </header>}
    {!favorites && <header className="panel-header">
      <div className="panel-title"><Zap size={16} /><h2>快捷指令</h2></div>
      <div className="panel-actions">
        <IconButton label="新建文件夹" onClick={() => editFolder()}><FolderPlus size={16} /></IconButton>
        <IconButton label="添加快捷指令" onClick={() => edit()}><Plus size={17} /></IconButton>
        <IconButton label="新建脚本" onClick={() => edit(undefined, undefined, "auto")}><FilePlus2 size={16} /></IconButton>
        {collapse && <IconButton label="收起快捷指令" onClick={collapse}><PanelLeft size={16} /></IconButton>}
      </div>
    </header>}
    {!favorites && !empty && <div className="asset-filter"><Search size={15} />
      <input type="search" aria-label="搜索快捷指令" placeholder="搜索名称或命令" value={filter} onChange={(event) => { setFilter(event.target.value); setContext(undefined); }} />
    </div>}
    <div className={"command-list" + (empty ? " is-empty" : "")}
      {...(!favorites ? folderDrop(commandDragType, moveCommand,
        folderPlacement(folderDragType, tree, undefined, moveFolder, true)) : {})}
      onContextMenu={(event) => showContext(event, "list")}>
      <ActionMenu label="快捷指令操作" contextOnly context={context?.kind === "list" ? context : undefined}
        onDismiss={() => setContext((current) => current?.kind === "list" ? undefined : current)} items={[
        { label: "新建快捷指令", action: () => edit() },
        { label: "新建脚本", action: () => edit(undefined, undefined, "auto") },
        ...(!favorites ? [{ label: "新建文件夹", action: () => editFolder() }] : []),
      ]} />
      {favorites ? <>
        {favoriteItems.map((command) => row(command))}
        {empty && <EmptyCard icon={<Star size={18} />} title={collection === "scripts" ? "暂无收藏脚本" : "暂无收藏指令"}>
          {collection === "commands" && <button type="button" className="pill primary" onClick={() => edit()}>新建指令</button>}
          {openLibrary && <button type="button" className="pill" onClick={openLibrary}>打开指令库</button>}
        </EmptyCard>}
      </> : <>
        {tree.children().map(folderRow)}
        {matching.filter((command) => !folders.some((folder) => folder.id === command.folder)).map((command) => row(command))}
        {query && !matching.length && !visibleFolders.size && <p className="inline-empty">没有匹配的快捷指令</p>}
        {empty && <EmptyCard icon={<Zap size={19} />} title="还没有快捷指令" text="保存常用命令或带参数的脚本。">
          <button type="button" className="pill primary" onClick={() => edit()}>添加快捷指令</button>
        </EmptyCard>}
      </>}
    </div>
    {!favorites && <footer className="asset-footer"><span>{matching.length} 条指令</span><span>{visibleFolders.size} 个文件夹</span></footer>}
    {editing && <Modal size={editing.scriptType ? "editor" : undefined}
      title={editing.scriptType ? (editing.name ? "编辑脚本" : "新建脚本") : (editing.name ? "编辑快捷指令" : "添加快捷指令")} dismiss={closeEdit}>
      <form autoComplete="off" onSubmit={saveCommand}>
        <div className="dialog-content quick-form">
          {editing.scriptType ? <label>文件名<span className="script-name">
            <input name="name" data-modal-focus required maxLength={140} value={scriptName} onChange={(event) => { setImportedName(""); setScriptName(event.target.value); }} />
            {suffix && <span className="muted">{suffix}</span>}
          </span>{filename !== scriptName.trim() && !suffix && <small className="muted">保存为 {filename}</small>}</label> : <label>名称<input name="name" data-modal-focus required maxLength={80}
            defaultValue={editing.name} placeholder="例如 查看容器日志" /></label>}
          <div className="quick-field"><span>文件夹</span><SelectField label="文件夹" value={editingFolder} change={setEditingFolder}
            options={[{ value: "", label: "根目录" }, ...tree.descendants().map(({ id, name }) => ({ value: id, label: name, title: tree.label(id), depth: tree.lineage(id).length - 1 }))]} /></div>
          {editing.scriptType && <div className="quick-field"><span>文件类型</span>
            <SelectField label="文件类型" value={editing.scriptType} options={[...scriptTypeOptions]}
              selectedLabel={editing.scriptType === "auto" && (scriptText.trim() || detectedType !== "text")
                ? scriptTypes.find(({ value }) => value === detectedType)?.label : undefined}
              change={(scriptType) => setEditing((item) => item && { ...item, scriptType })} />
          </div>}
          <div className="quick-field">
            <div className="command-field-heading">
              {editing.scriptType ? <span>内容</span> : <label htmlFor="shortcut-command-text">命令或 Bash 脚本</label>}
              <div className="sync-method">
                {editing.scriptType && <button type="button" className="pill" disabled={importing}
                  onClick={() => scriptFile.current?.click()}>{importing ? "正在导入…" : "导入文件"}</button>}
                {usesParameters(draftType) && <button type="button" className="pill" onMouseDown={(event) => event.preventDefault()}
                  onClick={insertParameter}><ListPlus size={14} />插入参数</button>}
              </div>
            </div>
            {draftType ? <>
              <input type="file" ref={scriptFile} hidden onChange={(event) => {
                importLocalFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }} />
              <div className={"script-drop" + (dropHover ? " drop-target" : "")} ref={dropZone}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  setDropHover(true);
                }} onDragLeave={(event) => {
                  if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropHover(false);
                }} onDrop={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setDropHover(false);
                  if (event.dataTransfer.files.length === 1) importLocalFile(event.dataTransfer.files[0]);
                  else setError("每次导入一个脚本文件");
                }}>
                <Suspense fallback={<p className="muted">正在加载编辑器…</p>}>
                  <ScriptEditor text={scriptText} type={draftType} dark={dark} change={setScriptText} handle={scriptEditor} />
                </Suspense>
              </div>
            </> : <textarea ref={commandText} id="shortcut-command-text" name="text" rows={5}
              spellCheck={false} autoCapitalize="off" required maxLength={32000} defaultValue={editing.text}
              placeholder="docker logs --tail 200 {{容器名}}" />}
          </div>
          {usesParameters(draftType) && <p className="parameter-hint">输入 <code>{"{{参数名}}"}</code>，使用时填写参数。</p>}
          <label className="checkbox"><input type="checkbox" name="favorite" defaultChecked={editing.favorite} />收藏</label>
          {error && <p role="alert" className="inline-error">{error}</p>}
        </div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={closeEdit}>取消</button>
          <button className="pill primary" disabled={importing}>保存</button></footer>
      </form>
    </Modal>}
    {folderEdit && <Modal title={folderEdit.name ? "重命名文件夹" : folderEdit.parent ? "新建子文件夹" : "新建文件夹"} dismiss={() => setFolderEdit(undefined)}>
      <form className="folder-form" autoComplete="off" onSubmit={saveFolder}>
        <div className="dialog-content"><label className="file-name-input">文件夹名称
          <input name="name" data-modal-focus required maxLength={80} defaultValue={folderEdit.name} /></label>
          {error && <p className="inline-error" role="alert">{error}</p>}</div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setFolderEdit(undefined)}>取消</button>
          <button className="pill primary">保存</button></footer>
      </form>
    </Modal>}
    {remove && <Modal title={remove.command ? "删除快捷指令" : "删除文件夹"} dismiss={() => setRemove(undefined)}>
      <div className="dialog-content"><p>删除「{remove.command?.name ?? remove.folder?.name}」？</p>
        {remove.folder && <p className="muted">此文件夹的快捷指令和子文件夹会移到上一级。</p>}</div>
      <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setRemove(undefined)}>取消</button>
        <button type="button" className="pill danger" onClick={confirmDelete}>删除</button></footer>
    </Modal>}
    {parameters && <Modal title={parameters.scriptType ? scriptFilename(parameters.name, parameters.scriptType) : parameters.name}
      dismiss={() => { if (!running) setParameters(undefined); }}>
      <form autoComplete="off" onSubmit={(event) => void fill(event)}>
        <div className="dialog-content quick-form">
          {parameters.scriptType ? <p className="muted">{scriptTypes.find(({ value }) => value === parameters.scriptType)?.label}</p>
            : <pre className="command-preview mono">{parameters.text}</pre>}
          {running && <p role="status" className="muted">正在上传脚本…</p>}
          {canRun(parameters.scriptType) && !(parameters.scriptType ? scriptConnected : connected) &&
            <p className="muted">{parameters.scriptType ? "请在 SSH 主机终端中运行脚本。" : "连接 SSH 主机后可填入终端。"}</p>}
          {copied && <p role="status" className="muted">已复制内容</p>}
          {parameterNames.map((name, index) => <label key={name}>{name}<input name={name} required data-modal-focus={index === 0 || undefined} maxLength={1024} /></label>)}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </div>
        <footer className="dialog-actions"><button type="button" className="pill" disabled={running} onClick={() => setParameters(undefined)}>取消</button>
          {parameters.scriptType && <button type="button" className={canRun(parameters.scriptType) ? "pill" : "pill primary"}
            onClick={() => void writeText(parameters.text).then(() => { setError(""); setCopied(true); })
              .catch((failure) => setError(message(failure)))}>复制内容</button>}
          {canRun(parameters.scriptType) && <>
            <button className="pill" value="insert" disabled={!(parameters.scriptType ? scriptConnected : connected) || running}>{parameters.scriptType ? "填入执行命令" : "仅填入"}</button>
            <button className="pill primary" value="execute" disabled={!(parameters.scriptType ? scriptConnected : connected) || running}>{parameters.scriptType ? "运行脚本" : "填入并执行"}</button>
          </>}</footer>
      </form>
    </Modal>}
  </section>;
}
