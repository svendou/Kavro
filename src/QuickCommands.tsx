import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ChevronDown, ChevronRight, FolderPlus, PanelLeft, Play, Plus, Search, Star, Zap } from "lucide-react";
import { id, moveItem } from "./data";
import { updateConfig } from "./settings";
import { ActionMenu, EmptyCard, folderDrop, FolderIcon, IconButton, Modal, SelectField } from "./ui";
import { commandParameters, renderCommand } from "./commandParameters";

type Command = { id: string; name: string; text: string; folder?: string; favorite?: boolean; order?: number; favoriteOrder?: number };
type Folder = { id: string; name: string };
const commandPrefix = "kavro-command:";
const commandDragType = "application/x-kavro-command";
const favoriteDragType = "application/x-kavro-favorite";
const folderPrefix = "kavro-command-folder:";
function readItems<T>(prefix: string) {
  return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
    try {
      const item = JSON.parse(localStorage.getItem(key) ?? "null");
      return item && typeof item.id === "string" && typeof item.name === "string" ? [item as T] : [];
    } catch { return []; }
  }).sort((a, b) => (a as { name: string }).name.localeCompare((b as { name: string }).name));
}
export function shortcutSuggestions() {
  return readItems<Command>(commandPrefix).filter((command) => command.favorite && typeof command.text === "string"
    && /^[ -~]{2,512}$/.test(command.text) && !commandParameters(command.text).length).map((command) => command.text.trim());
}
const announce = () => window.dispatchEvent(new Event("kavro-commands"));

export function QuickCommands({ connected, insert, favorites = false, collapse, openLibrary, header, clickAction }: {
  connected: boolean; clickAction: "paste" | "execute"; insert: (text: string, execute?: boolean) => void; favorites?: boolean; collapse?: () => void; openLibrary?: () => void; header?: ReactNode;
}) {
  const [commands, setCommands] = useState(() => readItems<Command>(commandPrefix).filter((cmd) => typeof cmd.text === "string"));
  const [folders, setFolders] = useState(() => readItems<Folder>(folderPrefix));
  const [showRootDrop, setShowRootDrop] = useState(false);
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Command>();
  const [editingFolder, setEditingFolder] = useState("");
  const [folderEdit, setFolderEdit] = useState<Folder>();
  const [remove, setRemove] = useState<{ command?: Command; folder?: Folder }>();
  const [parameters, setParameters] = useState<Command>();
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

  function edit(command?: Command, folder?: string) {
    setError("");
    setEditingFolder(command?.folder ?? folder ?? "");
    setEditing(command ?? { id: id(), name: "", text: "", folder, favorite: favorites });
  }
  function editFolder(folder?: Folder) {
    setError("");
    setFolderEdit(folder ?? { id: id(), name: "" });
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
    if (folder) setCollapsed((value) => ({ ...value, [folder]: false }));
    setShowRootDrop(false);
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
    if (!editing) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const text = String(data.get("text") ?? "").replace(/\r\n?/g, "\n").trimEnd();
    const folder = editingFolder || undefined;
    if (!name || !text.trim() || /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/.test(text)) {
      setError("请输入名称和有效的命令或脚本。");
      return;
    }
    try { commandParameters(text); } catch (failure) { setError(String(failure)); return; }
    store({ ...editing, name, text, folder, favorite: data.has("favorite") });
    setEditing(undefined);
  }
  function saveFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!folderEdit) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    if (folders.some((folder) => folder.id !== folderEdit.id && folder.name === name)) {
      setError("已有同名文件夹");
      return;
    }
    updateConfig({ [folderPrefix + folderEdit.id]: { ...folderEdit, name } });
    announce();
    setFolderEdit(undefined);
  }
  function confirmDelete() {
    if (remove?.command) updateConfig({}, [commandPrefix + remove.command.id]);
    if (remove?.folder) {
      const orphaned = commands.filter((command) => command.folder === remove.folder?.id);
      updateConfig(Object.fromEntries(orphaned.map((command) => [commandPrefix + command.id, { ...command, folder: undefined }])),
        [folderPrefix + remove.folder.id]);
    }
    announce();
    setRemove(undefined);
  }
  function open(command: Command, execute = clickAction === "execute") {
    setError("");
    if (connected && !commandParameters(command.text).length) insert(renderCommand(command.text, {}), execute);
    else setParameters(command);
  }
  function fill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parameters || !connected) return;
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    try {
      const button = (event.nativeEvent as SubmitEvent).submitter;
      insert(renderCommand(parameters.text, data), button instanceof HTMLButtonElement && button.value === "execute");
      setParameters(undefined);
    } catch (failure) { setError(String(failure)); }
  }

  function row(command: Command, nested = false) {
    const count = commandParameters(command.text).length;
    const dragType = favorites ? favoriteDragType : commandDragType;
    return <div key={command.id} className={"command-row" + (nested ? " nested" : "")}
      {...folderDrop(dragType, (id) => favorites ? reorderFavorites(id, command.id) : moveCommand(id, command.folder, command.id))}>
      <button type="button" className="command-open" draggable onDragEnd={() => setShowRootDrop(false)} onDragStart={(event) => {
        if (!favorites && command.folder) setShowRootDrop(true);
        event.dataTransfer.setData(dragType, command.id);
        event.dataTransfer.effectAllowed = "move";
      }} onClick={() => open(command)} title={command.name}>
        <Zap size={14} /><span><strong>{command.name}</strong></span>
      </button>
      {count > 0 && <span className="command-count" title={count + " 个参数"}>{count} 参数</span>}
      {count === 0 && connected && <IconButton label={clickAction === "execute" ? "填入终端" : "执行 " + command.name}
        onClick={() => open(command, clickAction !== "execute")}><Play size={13} /></IconButton>}
      <IconButton label={command.favorite ? "取消收藏" : "收藏"} active={!!command.favorite}
        onClick={() => store({ ...command, favorite: !command.favorite })}><Star size={15} fill={command.favorite ? "currentColor" : "none"} /></IconButton>
      <ActionMenu label={command.name + " 操作"} items={[
        { label: "编辑", action: () => edit(command) },
        { label: "预览", action: () => { setError(""); setParameters(command); } },
        { label: "删除", danger: true, action: () => setRemove({ command }) },
      ]} />
    </div>;
  }
  const query = filter.trim().toLocaleLowerCase();
  const matching = commands.filter(({ name, text }) => name.toLocaleLowerCase().includes(query) || text.toLocaleLowerCase().includes(query))
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const visibleFolders = folders.filter(({ id }) => !query || matching.some((command) => command.folder === id));
  const favoriteItems = commands.filter((command) => command.favorite)
    .sort((a, b) => (a.favoriteOrder ?? Infinity) - (b.favoriteOrder ?? Infinity));
  const empty = favorites ? !favoriteItems.length : !folders.length && !commands.length;
  let parameterNames: string[] = [];
  if (parameters) {
    try { parameterNames = commandParameters(parameters.text); } catch { /* Show the validation error in the dialog. */ }
  }

  return <section className={favorites ? "favorite-commands" : "island assets command-library"} aria-label={favorites ? "收藏的快捷指令" : "快捷指令"}>
    {favorites && <header className="docker-tabs docker-toolbar">
      {header}
      <div className="panel-actions">
        <IconButton label="新建收藏快捷指令" onClick={() => edit()}><Plus size={16} /></IconButton>
      </div>
    </header>}
    {!favorites && <header className="panel-header">
      <div className="panel-title"><Zap size={16} /><h2>快捷指令</h2></div>
      <div className="panel-actions">
        <IconButton label="新建文件夹" onClick={() => editFolder()}><FolderPlus size={16} /></IconButton>
        <IconButton label="添加快捷指令" onClick={() => edit()}><Plus size={17} /></IconButton>
        {collapse && <IconButton label="收起快捷指令" onClick={collapse}><PanelLeft size={16} /></IconButton>}
      </div>
    </header>}
    {!favorites && !empty && <div className="asset-filter"><Search size={15} />
      <input type="search" aria-label="搜索快捷指令" placeholder="搜索名称或命令" value={filter} onChange={(event) => setFilter(event.target.value)} />
    </div>}
    <div className={"command-list" + (empty ? " is-empty" : "")}>
      {favorites ? <>
        {favoriteItems.map((command) => row(command))}
        {empty && <EmptyCard icon={<Star size={18} />} title="暂无收藏指令"
          text="在指令库中标星，或直接在这里新建。">
          <button type="button" className="pill primary" onClick={() => edit()}>新建指令</button>
          {openLibrary && <button type="button" className="pill" onClick={openLibrary}>打开指令库</button>}
        </EmptyCard>}
      </> : <>
        {showRootDrop && <div className="command-root" {...folderDrop(commandDragType, moveCommand)}><FolderIcon />拖到此处移回根目录</div>}
        {visibleFolders.map((folder) => <section className="command-group" key={folder.id}>
          <div className="asset-folder" {...folderDrop(commandDragType, (id) => moveCommand(id, folder.id))}>
            <button className="group-row" type="button" aria-expanded={Boolean(query) || !collapsed[folder.id]}
              onClick={() => setCollapsed((state) => ({ ...state, [folder.id]: !state[folder.id] }))}>
              {!query && collapsed[folder.id] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              <FolderIcon /><span className="group-name">{folder.name}</span>
            </button>
            <ActionMenu label={folder.name + " 操作"} items={[
              { label: "在此添加指令", action: () => edit(undefined, folder.id) },
              { label: "重命名文件夹", action: () => editFolder(folder) },
              { label: "删除文件夹", danger: true, action: () => setRemove({ folder }) },
            ]} />
          </div>
          {(query || !collapsed[folder.id]) && matching.filter((command) => command.folder === folder.id).map((command) => row(command, true))}
        </section>)}
        {matching.filter((command) => !folders.some((folder) => folder.id === command.folder)).map((command) => row(command))}
        {query && !matching.length && <p className="inline-empty">没有匹配的快捷指令</p>}
        {empty && <EmptyCard icon={<Zap size={19} />} title="还没有快捷指令" text="保存常用命令或带参数的脚本。">
          <button type="button" className="pill primary" onClick={() => edit()}>添加快捷指令</button>
        </EmptyCard>}
      </>}
    </div>
    {!favorites && <footer className="asset-footer"><span>{matching.length} 条指令</span><span>{visibleFolders.length} 个文件夹</span></footer>}
    {editing && <Modal title={editing.name ? "编辑快捷指令" : "添加快捷指令"} dismiss={() => setEditing(undefined)}>
      <form onSubmit={saveCommand}>
        <div className="dialog-content quick-form">
          <label>名称<input name="name" data-modal-focus required maxLength={80} defaultValue={editing.name} placeholder="例如 查看容器日志" /></label>
          <div className="quick-field"><span>文件夹</span><SelectField label="文件夹" value={editingFolder} change={setEditingFolder}
            options={[{ value: "", label: "根目录" }, ...folders.map(({ id, name }) => ({ value: id, label: name }))]} /></div>
          <label>命令或 Bash 脚本<textarea name="text" rows={5} required maxLength={32000} defaultValue={editing.text}
            placeholder="docker logs --tail 200 {{容器名}}" /></label>
          <p className="parameter-hint">输入 <code>{"{{参数名}}"}</code>，使用指令时填写参数。</p>
          <label className="checkbox"><input type="checkbox" name="favorite" defaultChecked={editing.favorite} />收藏</label>
          {error && <p role="alert" className="inline-error">{error}</p>}
        </div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setEditing(undefined)}>取消</button>
          <button className="pill primary">保存</button></footer>
      </form>
    </Modal>}
    {folderEdit && <Modal title={folderEdit.name ? "重命名文件夹" : "新建文件夹"} dismiss={() => setFolderEdit(undefined)}>
      <form className="folder-form" onSubmit={saveFolder}>
        <div className="dialog-content"><label className="file-name-input">文件夹名称
          <input name="name" data-modal-focus required maxLength={80} defaultValue={folderEdit.name} /></label>
          {error && <p className="inline-error" role="alert">{error}</p>}</div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setFolderEdit(undefined)}>取消</button>
          <button className="pill primary">保存</button></footer>
      </form>
    </Modal>}
    {remove && <Modal title={remove.command ? "删除快捷指令" : "删除文件夹"} dismiss={() => setRemove(undefined)}>
      <div className="dialog-content"><p>删除「{remove.command?.name ?? remove.folder?.name}」？</p>
        {remove.folder && <p className="muted">文件夹内的指令会移到根目录。</p>}</div>
      <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setRemove(undefined)}>取消</button>
        <button type="button" className="pill danger" onClick={confirmDelete}>删除</button></footer>
    </Modal>}
    {parameters && <Modal title={parameters.name} dismiss={() => setParameters(undefined)}>
      <form onSubmit={fill}>
        <div className="dialog-content quick-form">
          <pre className="command-preview mono">{parameters.text}</pre>
          {!connected && <p className="muted">连接 SSH 主机后可填入终端。</p>}
          {parameterNames.map((name, index) => <label key={name}>{name}<input name={name} required data-modal-focus={index === 0 || undefined} maxLength={1024} /></label>)}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setParameters(undefined)}>取消</button>
          <button className="pill" value="insert" disabled={!connected}>仅填入</button>
          <button className="pill primary" value="execute" disabled={!connected}>填入并执行</button></footer>
      </form>
    </Modal>}
  </section>;
}
