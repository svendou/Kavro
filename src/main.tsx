import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Activity, Box, Brush, ChevronDown, ChevronRight, CircleHelp, FolderOpen, Maximize2, Minus, PanelLeft, Plus, Search, Server, ShieldCheck, SplitSquareHorizontal, SplitSquareVertical, SquareTerminal, Zap, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import { FileDock } from "./FileDock";
import type { DockMode } from "./FileDock";
import { Docker, LogViewer, Telemetry } from "./Inspector";
import { TerminalPane } from "./TerminalPane";
import { groupPrefix, hasDesktop, hostPrefix, id, message, readGroups, readHosts, request, writeHost } from "./data";
import type { Auth, Connection, Host, WorkspaceTab } from "./data";
import { ActionMenu, FolderIcon, IconButton, Modal } from "./ui";
import { Resizer } from "./Resizer";
import { PasswordInput } from "./PasswordInput";
import { QuickCommands } from "./QuickCommands";
import { Updates, useUpdates } from "./Updates";
import "@fontsource-variable/jetbrains-mono";
import "./style.css";

const desktopWindow = hasDesktop ? getCurrentWindow() : undefined;
const customTitleBar = !!desktopWindow && /Windows/i.test(navigator.userAgent);
const initialProfile = new URLSearchParams(location.search).get("host");

function sshTab(host: Connection): WorkspaceTab {
  const { secret: _secret, remember: _remember, ...profile } = host;
  const key = id();
  return { id: key, name: host.name, host: profile, panes: [{ id: key, host }], direction: "row", focusedPaneId: key };
}

function HostDialog({ initial, group, dismiss, save, connect, remove }: {
  initial: Host | null; group?: string; dismiss: () => void; save: (host: Host) => void;
  connect: (host: Connection) => void; remove: (host: Host) => void;
}) {
  const [auth, setAuth] = useState(initial?.keyFile ? "key" : "password");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const hostname = value("hostname");
    const port = Number(value("port"));
    const username = value("username");
    if (!hostname || !username) return;
    const host: Host = {
      id: initial?.id ?? id(), name: value("name") || hostname, hostname, port, username,
      group: value("group") || "服务器",
      keyFile: auth === "key" ? value("keyFile") : undefined,
      fingerprint: initial?.hostname === hostname && initial.port === port ? initial.fingerprint : undefined,
    };
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (button instanceof HTMLButtonElement && button.value === "save") save(host);
    else connect({ ...host, secret: String(data.get("secret") || "") || undefined, remember: data.has("remember") });
  }
  return <Modal title={initial ? "SSH 主机" : "添加 SSH 主机"} dismiss={dismiss}>
    <form className="host-form" onSubmit={submit}>
      <div className="form-grid">
        <label>名称<input name="name" defaultValue={initial?.name} placeholder="例如 开发服务器" autoFocus /></label>
        <label>分组<input name="group" defaultValue={initial?.group ?? group} placeholder="服务器" /></label>
        <label>主机名或 IP<input name="hostname" defaultValue={initial?.hostname} placeholder="server.example.com" required autoCapitalize="off" /></label>
        <label>端口<input type="number" name="port" defaultValue={initial?.port ?? 22} min={1} max={65535} required /></label>
        <label>用户名<input name="username" defaultValue={initial?.username ?? "root"} required /></label>
        <label>认证方式<select value={auth} onChange={(event) => setAuth(event.target.value)}><option value="password">密码</option><option value="key">SSH 私钥</option></select></label>
        {auth === "key" && <label className="form-wide">本机私钥路径<input name="keyFile" defaultValue={initial?.keyFile} placeholder="/home/user/.ssh/id_ed25519" required /></label>}
        <PasswordInput key={auth} label={auth === "key" ? "私钥密码（可选）" : "密码"} host={auth === (initial?.keyFile ? "key" : "password") ? initial : null} />
      </div>
      <label className="checkbox form-note"><input type="checkbox" name="remember" />连接成功后保存到系统凭据库</label>
      <footer className="dialog-actions">
        {initial && <button type="button" className="pill danger" onClick={() => remove(initial)}>移除主机</button>}
        <span className="spacer" />
        <button className="pill" type="submit" value="save">保存主机</button>
        <button className="pill primary" type="submit" value="connect">保存并连接</button>
      </footer>
    </form>
  </Modal>;
}

function Assets({ hosts, folders, selected, connected, isOpen, onPick, newSession, newWindow, edit, clone, remove, forget, add, addFolder, collapse }: {
  hosts: Host[]; folders: string[]; selected?: string; connected: Set<string>; isOpen: (host: Host) => boolean;
  onPick: (host: Host) => void; newSession: (host: Host) => void; newWindow: (host: Host) => void; edit: (host: Host) => void; clone: (host: Host) => void;
  remove: (host: Host) => void; forget: (host: Host) => void;
  add: (group?: string) => void; addFolder: () => void; collapse: () => void;
}) {
  const [context, setContext] = useState<{ id?: string; group?: string; x: number; y: number }>();
  const previouslyOpen = useRef(false);
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const groups = new Map<string, Host[]>();
  const query = filter.trim().toLocaleLowerCase();
  for (const folder of folders) {
    if (!query || folder.toLocaleLowerCase().includes(query)) groups.set(folder, []);
  }
  for (const host of hosts) {
    if (query && ![host.name, host.hostname, host.group, host.username].some((value) => value.toLocaleLowerCase().includes(query))) continue;
    const group = groups.get(host.group) ?? [];
    group.push(host);
    groups.set(host.group, group);
  }
  return <aside className="island assets">
    <header className="panel-header"><div className="panel-title"><Server size={16} /><h2>资产列表</h2></div><div className="panel-actions"><IconButton label="添加 SSH 主机" onClick={() => add()}><Plus size={17} /></IconButton><IconButton label="收起资产列表" onClick={collapse}><PanelLeft size={16} /></IconButton></div></header>
    <div className="asset-filter"><Search size={15} /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="搜索主机、IP 或分组" aria-label="搜索资产列表" /></div>
    <div className="asset-list" onContextMenu={(event) => {
      event.preventDefault();
      setContext({ x: event.clientX, y: event.clientY });
    }}>
      <ActionMenu label="资产列表操作" contextOnly context={context && !context.id ? context : undefined} items={[
        { label: "新建文件夹", action: addFolder },
        { label: "新建 SSH 连接", action: () => add(context?.group) },
      ]} />
      {Array.from(groups, ([group, children]) => <section className="asset-group" key={group}>
        <button className="group-row" onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setContext({ group, x: event.clientX, y: event.clientY });
        }} aria-expanded={collapsed[group] !== true} onClick={() => setCollapsed((value) => ({ ...value, [group]: !value[group] }))}>
          {collapsed[group] === true ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<FolderIcon /><span className="group-name">{group}</span><span className="group-count">{children.length}</span>
        </button>
        {collapsed[group] !== true && children.map((host) => <div key={host.id} className={"asset-row host" + (selected === host.id ? " current" : "")}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setContext({ id: host.id, x: event.clientX, y: event.clientY });
          }}>
          <button className="host-open" type="button" onClick={(event) => {
            if (event.detail === 1) previouslyOpen.current = isOpen(host);
            if (event.detail < 2) onPick(host);
          }} onDoubleClick={() => { if (previouslyOpen.current) newWindow(host); }} title={host.name + " · " + host.username + "@" + host.hostname}>
            <Server size={15} /><span><strong>{host.name}</strong><small className="mono">{host.username}@{host.hostname}</small></span>
            <i className={connected.has(host.id) ? "status-dot connected" : "status-dot"} role="img" aria-label={connected.has(host.id) ? "已连接" : "未连接"} />
          </button>
          <ActionMenu label={host.name + " 操作"} context={context?.id === host.id ? context : undefined} items={[
            { label: "新建会话", action: () => newSession(host) },
            { label: "在新窗口连接", action: () => newWindow(host) },
            { label: "编辑主机", action: () => edit(host) },
            { label: "复制连接", action: () => clone(host) },
            { label: "清除已保存凭据", action: () => forget(host) },
            { label: "移除主机", danger: true, action: () => remove(host) },
          ]} />
        </div>)}
      </section>)}
      {!groups.size && <div className="assets-empty">
        <FolderOpen size={20} />
        <p>{query ? "没有匹配的主机" : "还没有 SSH 主机"}</p>
        {!query && <button className="text-action" onClick={() => add()}>添加第一台主机</button>}
      </div>}
    </div>
    <footer className="asset-footer"><span>{hosts.length} 台主机</span><button className="text-action" onClick={() => add()}>添加主机</button></footer>
  </aside>;
}

type Prompt =
  | { kind: "trust"; paneId: string; host: Host; fingerprint: string; finish: (value: boolean) => void }
  | { kind: "credential"; paneId: string; host: Host; reason: string | null; finish: (value?: Auth) => void };

function CredentialPrompt({ prompt, done }: { prompt: Extract<Prompt, { kind: "credential" }>; done: (auth?: Auth) => void }) {
  const password = !prompt.host.keyFile;
  return <Modal title={password ? "输入 SSH 密码" : "解锁 SSH 私钥"} dismiss={() => done()}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      done({ secret: String(data.get("secret") ?? ""), remember: data.has("remember") });
    }}>
      <div className="dialog-content credential-form">
        <p className="mono">{prompt.host.username}@{prompt.host.hostname}:{prompt.host.port}</p>
        {prompt.reason && <p className="inline-error" role="alert">{prompt.reason}</p>}
        <PasswordInput label={password ? "SSH 密码" : "私钥口令"} required={password} autoFocus />
        <label className="checkbox"><input type="checkbox" name="remember" />连接成功后保存到系统凭据库</label>
      </div>
      <footer className="dialog-actions"><button type="button" className="pill" onClick={() => done()}>取消</button><button className="pill primary">连接</button></footer>
    </form>
  </Modal>;
}

function readLayout() {
  const defaults = { left: 235, right: 290, dock: 315 };
  try {
    const stored = JSON.parse(localStorage.getItem("kavro-layout") ?? "{}");
    return {
      left: Number.isFinite(stored.left) ? Math.min(380, Math.max(175, stored.left)) : defaults.left,
      right: Number.isFinite(stored.right) ? Math.min(420, Math.max(220, stored.right)) : defaults.right,
      dock: Number.isFinite(stored.dock) ? Math.min(600, Math.max(170, stored.dock)) : defaults.dock,
    };
  } catch {
    return defaults;
  }
}

function App() {
  const [hosts, setHosts] = useState(readHosts);
  const [folders, setFolders] = useState(readGroups);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => {
    const host = hosts.find((host) => host.id === initialProfile);
    return host ? [sshTab(host)] : [];
  });
  const [active, setActive] = useState(() => tabs[0]?.id ?? "");
  const [page, setPage] = useState<"terminal" | "docker">("terminal");
  const [dock, setDock] = useState<DockMode>("collapsed");
  const [layout, setLayout] = useState(readLayout);
  const [tool, setTool] = useState<{ pane: string; action: "search" | "clear" | "paste"; sequence: string; text?: string }>();
  useEffect(() => { localStorage.setItem("kavro-layout", JSON.stringify(layout)); }, [layout]);
  const [showAssets, setShowAssets] = useState(() => window.innerWidth >= 1020);
  const [showMetrics, setShowMetrics] = useState(() => window.innerWidth >= 1150);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [hostDialog, setHostDialog] = useState<Host | null | undefined>();
  const [newGroup, setNewGroup] = useState<string>();
  const [folderDialog, setFolderDialog] = useState(false);
  const [folderError, setFolderError] = useState("");
  const [inspector, setInspector] = useState<"containers" | "logs" | "commands">("containers");
  const [commandsDialog, setCommandsDialog] = useState(false);
  const [logs, setLogs] = useState<{ session: string; title: string; content: string }>();
  const [logsOpen, setLogsOpen] = useState(false);
  const [output, setOutput] = useState<{ title: string; content: string }>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [removal, setRemoval] = useState<Host>();
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [help, setHelp] = useState(false);
  const tab = tabs.find((tab) => tab.id === active);
  const session = tab?.host && online[tab.focusedPaneId] ? tab.focusedPaneId : null;
  const connected = new Set(tabs.filter((entry) => entry.panes.some((pane) => online[pane.id])).flatMap((entry) => entry.host ? [entry.host.id] : []));

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (!event.key || event.key === "kavro-hosts" || event.key.startsWith(hostPrefix)) setHosts(readHosts());
      if (!event.key || event.key.startsWith(groupPrefix)) setFolders(readGroups());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const onPath = useCallback((key: string, path: string) => setPaths((current) => current[key] === path ? current : { ...current, [key]: path }), []);
  const onStatus = useCallback((key: string, value: boolean) => setOnline((current) => ({ ...current, [key]: value })), []);
  const onFocus = useCallback((paneId: string) => {
    setTabs((current) => current.map((entry) => entry.focusedPaneId !== paneId && entry.panes.some((pane) => pane.id === paneId)
      ? { ...entry, focusedPaneId: paneId } : entry));
  }, []);
  const notify = useCallback((text: string) => {
    clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => setNotice(""), 6500);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const updates = useUpdates(desktopWindow?.label === "main");
  const prompts = useRef<Prompt[]>([]);
  const enqueue = useCallback((item: Prompt) => {
    prompts.current.push(item);
    if (prompts.current.length === 1) setPrompt(item);
  }, []);
  const trust = useCallback((host: Host, fingerprint: string, paneId: string) => new Promise<boolean>((finish) => {
    enqueue({ kind: "trust", host, fingerprint, paneId, finish });
  }), [enqueue]);
  const askCredential = useCallback((host: Host, reason: string | null, paneId: string) => new Promise<Auth | undefined>((finish) => {
    enqueue({ kind: "credential", host, reason, paneId, finish });
  }), [enqueue]);

  function finishPrompt(value?: boolean | Auth) {
    const current = prompts.current.shift();
    if (!current) return;
    if (current.kind === "trust") {
      if (value === true) {
        const host = readHosts().find((host) =>
          host.id === current.host.id && host.hostname === current.host.hostname && host.port === current.host.port);
        if (host) {
          writeHost(host.id, { ...host, fingerprint: current.fingerprint });
          setHosts(readHosts());
        }
      }
      current.finish(value === true);
    } else {
      current.finish(typeof value === "object" ? value : undefined);
    }
    setPrompt(prompts.current[0]);
  }
  function abandonPrompts(ids: string[]) {
    prompts.current = prompts.current.filter((item) => {
      if (!ids.includes(item.paneId)) return true;
      if (item.kind === "trust") item.finish(false);
      else item.finish();
      return false;
    });
    setPrompt(prompts.current[0]);
  }
  function saveHost(host: Host) {
    writeHost(host.id, host);
    setHosts(readHosts());
    setHostDialog(undefined);
  }
  async function forgetHost(host: Host, remove = false) {
    try {
      await request("forget_ssh_credential", { profile: host.id });
      if (remove) {
        writeHost(host.id, null);
        setHosts(readHosts());
      }
      notify(remove ? "已移除「" + host.name + "」" : "已清除「" + host.name + "」的系统凭据");
    } catch (error) {
      notify(message(error));
    }
  }
  function activate(tab: WorkspaceTab) {
    setTabs((current) => [...current, tab]);
    setActive(tab.id);
    setPage("terminal");
    setDock((current) => current === "full" ? "split" : current);
  }
  function openSSH(connection: Connection) {
    const { secret: _secret, remember: _remember, ...host } = connection;
    saveHost(host);
    activate(sshTab(connection));
  }
  function addHost(group?: string) {
    setNewGroup(group);
    setHostDialog(null);
  }
  function addFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    if (readGroups().includes(name) || readHosts().some((host) => host.group === name)) {
      setFolderError("同名文件夹已存在");
      return;
    }
    localStorage.setItem(groupPrefix + name, "1");
    setFolders(readGroups());
    setFolderDialog(false);
  }
  function openWindow(host: Host) {
    void request("open_host_window", { profile: host.id }).catch((error) => notify(message(error)));
  }
  function pickTab(key: string) {
    setActive(key);
    setPage("terminal");
    if (dock === "full") setDock("split");
  }
  function reconnect(entry: WorkspaceTab, host = hosts.find((item) => item.id === entry.host?.id) ?? entry.host, paneId?: string) {
    if (!host || entry.container) return;
    const source = entry.panes.find((pane) => online[pane.id] && pane.id !== paneId);
    const fresh = id();
    const oldIds = source && paneId ? [paneId] : entry.panes.map((pane) => pane.id);
    abandonPrompts(oldIds);
    const panes = source && paneId
      ? entry.panes.map((pane) => pane.id === paneId ? { id: fresh, source: source.id } : pane)
      : [{ id: fresh, host }];
    setTabs((current) => current.map((tab) => tab.id === entry.id ? { ...tab, host, name: host.name, panes, focusedPaneId: fresh } : tab));
    pickTab(entry.id);
  }
  function pickHost(host: Host) {
    const candidates = tabs.filter((entry) => entry.host?.id === host.id && !entry.container);
    const existing = candidates.find((entry) =>
      entry.host?.hostname === host.hostname && entry.host.port === host.port && entry.host.username === host.username &&
      entry.host.keyFile === host.keyFile && entry.panes.some((pane) => online[pane.id] !== false));
    if (existing) {
      pickTab(existing.id);
      const pane = existing.panes.find((pane) => online[pane.id]);
      if (!online[existing.focusedPaneId] && pane) onFocus(pane.id);
    } else {
      const ended = candidates.find((entry) => entry.panes.every((pane) => online[pane.id] === false));
      if (ended) reconnect(ended, host);
      else activate(sshTab(host));
    }
  }
  function closeTab(key: string) {
    const index = tabs.findIndex((value) => value.id === key);
    const remaining = tabs.filter((value) => value.id !== key);
    abandonPrompts(tabs[index]?.panes.map((pane) => pane.id) ?? []);
    setTabs(remaining);
    if (active === key) setActive(remaining[Math.max(0, index - 1)]?.id ?? "");
  }
  function split(direction: "row" | "column") {
    if (!tab || !session) return;
    const pane = { id: id(), source: session ?? undefined };
    setTabs((current) => current.map((entry) => entry.id === tab.id ? { ...entry, panes: [...entry.panes, pane], direction, focusedPaneId: pane.id } : entry));
  }
  function closePane(key: string) {
    if (!tab || tab.panes.length === 1) return;
    abandonPrompts([key]);
    setTabs((current) => current.map((entry) => {
      if (entry.id !== tab.id) return entry;
      const panes = entry.panes.filter((pane) => pane.id !== key);
      return { ...entry, panes, focusedPaneId: entry.focusedPaneId === key ? panes[0].id : entry.focusedPaneId };
    }));
  }
  function openContainer(container: string, name: string) {
    if (!session || !tab?.host) return;
    const key = id();
    activate({ id: key, name, host: tab.host, panes: [{ id: key, source: session, container }], direction: "row", focusedPaneId: key, container: true });
  }
  const switchFiles = () => { setPage("terminal"); setDock((current) => current === "full" ? "split" : "full"); };
  const showOutput = (title: string, content: string) => setOutput({ title, content });
  function showLogs(target: string, title: string, content: string) {
    setLogs({ session: target, title, content });
    setInspector("logs");
    setLogsOpen(true);
  }
  function insertCommand(text: string) {
    if (!session) return;
    pickTab(active);
    setCommandsDialog(false);
    setTool({ pane: session, action: "paste", text, sequence: id() });
  }
  function windowAction(action: () => Promise<void>) {
    void action().catch((error) => notify(message(error)));
  }

  return <div className="app" onContextMenu={(event) => {
    if (!(event.target instanceof HTMLElement && event.target.closest("input, textarea"))) event.preventDefault();
  }}>
    <header className={customTitleBar ? "app-header custom-title" : "app-header"}>
      <div className="brand" data-tauri-drag-region><span className="brand-mark" data-tauri-drag-region><SquareTerminal size={20} /></span><h1 data-tauri-drag-region>Kavro</h1></div>
      {customTitleBar && <div className="title-drag" data-tauri-drag-region />}
      <div className="app-actions">
        {updates.available && <button type="button" className="pill update-badge" onClick={() => setHelp(true)}>更新至 v{updates.available.version}</button>}
        {customTitleBar && desktopWindow && <div className="window-buttons">
          <IconButton label="最小化" onClick={() => windowAction(() => desktopWindow.minimize())}><Minus size={15} /></IconButton>
          <IconButton label="最大化或还原" onClick={() => windowAction(() => desktopWindow.toggleMaximize())}><Maximize2 size={13} /></IconButton>
          <IconButton label="关闭窗口" onClick={() => windowAction(() => desktopWindow.close())}><X size={17} /></IconButton>
        </div>}
      </div>
    </header>
    <div className="app-body">
      <nav className="rail" aria-label="快捷导航">
        <div><IconButton label="资产列表" active={showAssets} onClick={() => setShowAssets((value) => !value)}><PanelLeft size={18} /></IconButton>
          <IconButton label="终端工作台" active={page === "terminal" && dock !== "full"} onClick={() => { setPage("terminal"); if (dock === "full") setDock("split"); }}><SquareTerminal size={20} /></IconButton>
          <IconButton label="Xftp 文件传输" active={page === "terminal" && dock === "full"} onClick={switchFiles}><FolderOpen size={20} /></IconButton>
          <IconButton label="快捷指令" onClick={() => setCommandsDialog(true)}><Zap size={19} /></IconButton>
          <IconButton label="Docker" active={page === "docker"} onClick={() => { setPage("docker"); if (dock === "full") setDock("split"); }}><Box size={20} /></IconButton>
          <IconButton label="主机监控" active={showMetrics} onClick={() => setShowMetrics((value) => !value)}><Activity size={20} /></IconButton></div>
        <IconButton label="关于 Kavro" onClick={() => setHelp(true)}><CircleHelp size={20} /></IconButton>
      </nav>
      <div className={`desk ${showAssets ? "with-assets" : ""} ${showMetrics ? "with-inspector" : ""}`}
        style={{ "--left-width": layout.left + "px", "--right-width": layout.right + "px", "--dock-height": layout.dock + "px" } as CSSProperties}>
        {showAssets && <Assets hosts={hosts} folders={folders} selected={tab?.host.id} connected={connected} onPick={pickHost} edit={setHostDialog}
          isOpen={(host) => tabs.some((entry) => entry.host.id === host.id && !entry.container)}
          newSession={(host) => activate(sshTab(host))} newWindow={openWindow}
          clone={(host) => saveHost({ ...host, id: id(), name: host.name + " 副本" })} remove={setRemoval} forget={(host) => void forgetHost(host)}
          add={addHost} addFolder={() => { setFolderError(""); setFolderDialog(true); }} collapse={() => setShowAssets(false)} />}
        {showAssets && <Resizer label="调节资产列表宽度" axis="x" value={layout.left} min={175} max={380} onChange={(left) => setLayout((current) => ({ ...current, left }))} />}
        <main className="workbench">
          <div className="terminal-space" hidden={dock === "full"}>
            <section className="island terminal-island" aria-label="终端工作区">
              <header className="terminal-tabs">
                <div role="tablist" aria-label="终端会话" className="tab-list">
                  {tabs.map((entry) => <div className={entry.id === active ? (page === "terminal" ? "tab active" : "tab related") : "tab"} key={entry.id}>
                    <button role="tab" aria-selected={entry.id === active && page === "terminal"} title={entry.name} onClick={() => pickTab(entry.id)}>{entry.container ? <Box size={15} /> : <Server size={15} />}<span>{entry.name}</span>{entry.host && <i className={entry.panes.some((pane) => online[pane.id]) ? "status-dot connected" : "status-dot"} role="img"
                      aria-label={entry.panes.some((pane) => online[pane.id]) ? "已连接" : "未连接"} />}</button>
                    <IconButton label={`关闭 ${entry.name}`} onClick={() => closeTab(entry.id)}><X size={13} /></IconButton>
                  </div>)}
                </div>
                {page === "docker" && <div className="tab active docker-active" role="tab" aria-selected="true"><Box size={15} />当前主机 Docker</div>}
                <IconButton label="新建 SSH 连接" onClick={() => addHost()}><Plus size={17} /></IconButton>
              </header>
              <div className="terminal-toolbar" hidden={page !== "terminal" || !tab}>
                <div className="breadcrumb"><span>{tab?.host.group}</span><ChevronRight size={13} /><strong>{tab?.name ?? "终端"}</strong>
                  {session && paths[session] && <><ChevronRight size={13} /><span className="mono">{paths[session]}</span></>}</div>
                <div className="panel-actions">
                  <IconButton label="查找终端内容" disabled={!tab} onClick={() => { if (tab) setTool({ pane: tab.focusedPaneId, action: "search", sequence: id() }); }}><Search size={15} /></IconButton>
                  <IconButton label="清空终端显示" disabled={!tab} onClick={() => { if (tab) setTool({ pane: tab.focusedPaneId, action: "clear", sequence: id() }); }}><Brush size={15} /></IconButton>
                  <IconButton label="左右分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("row")}><SplitSquareHorizontal size={16} /></IconButton>
                  <IconButton label="上下分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("column")}><SplitSquareVertical size={16} /></IconButton>
                </div>
              </div>
              <div className="terminals" hidden={page !== "terminal"}>
                {!tabs.length && <div className="inline-empty"><SquareTerminal size={24} /><button className="pill primary" onClick={() => addHost()}>新建 SSH 连接</button></div>}
                {tabs.map((entry) => <div key={entry.id} hidden={entry.id !== active} className={"pane-set " + entry.direction}>
                  {entry.panes.map((pane, index) => <div className={"pane-slot" + (entry.focusedPaneId === pane.id ? " focused" : "")} key={pane.id}>
                    {entry.panes.length > 1 && <div className="pane-label"><span>分屏 {index + 1}</span><IconButton label={`关闭分屏 ${index + 1}`} onClick={() => closePane(pane.id)}><X size={13} /></IconButton></div>}
                    <TerminalPane pane={pane} onPath={onPath} onStatus={onStatus} onFocus={onFocus} trust={trust} askCredential={askCredential} notify={notify}
                      tool={tool?.pane === pane.id ? tool : undefined}
                      reconnect={entry.host && !entry.container ? () => reconnect(entry, undefined, pane.id) : undefined} />
                  </div>)}
                </div>)}
              </div>
              {page === "docker" && <Docker session={session} openContainer={openContainer} showOutput={showOutput} showLogs={showLogs} notify={notify} />}
            </section>
          </div>
          {dock === "split" && <Resizer label="调节 Xftp 高度" axis="y" value={layout.dock} min={170} max={600} reverse onChange={(dock) => setLayout((current) => ({ ...current, dock }))} />}
          <div className={`dock-space ${dock}`}><FileDock mode={dock} setMode={setDock} session={session} cwd={session ? paths[session] : undefined} /></div>
        </main>
        {showMetrics && <Resizer label="调节主机监控宽度" axis="x" value={layout.right} min={220} max={420} reverse onChange={(right) => setLayout((current) => ({ ...current, right }))} />}
        {showMetrics && <aside className="inspector">
          <Telemetry session={session} />
          <section className="island inspector-tools">
            <div className="docker-tabs" aria-label="主机工具">
              {([["containers", "容器"], ["logs", "日志"], ["commands", "快捷指令"]] as const).map(([key, label]) =>
                <button key={key} className={inspector === key ? "selected" : ""} aria-pressed={inspector === key}
                  onClick={() => setInspector(key)}>{label}</button>)}
            </div>
            <div className="inspector-content" hidden={inspector !== "containers"}>
              <Docker session={session} compact openContainer={openContainer} showOutput={showOutput} showLogs={showLogs} notify={notify} />
            </div>
            {inspector === "logs" && <div className="inspector-content">{logs && logs.session === session
              ? <><button className="text-action log-expand" onClick={() => setLogsOpen(true)}>展开日志</button><LogViewer content={logs.content} /></>
              : <div className="inline-empty">从容器菜单选择「查看日志」</div>}</div>}
            {inspector === "commands" && <QuickCommands connected={Boolean(session)} insert={insertCommand} />}
          </section>
        </aside>}
      </div>
    </div>
    {hostDialog !== undefined && <HostDialog initial={hostDialog} group={newGroup} dismiss={() => setHostDialog(undefined)} save={saveHost} connect={openSSH}
      remove={(host) => { setHostDialog(undefined); setRemoval(host); }} />}
    {folderDialog && <Modal title="新建文件夹" dismiss={() => setFolderDialog(false)}>
      <form className="credential-form" onSubmit={addFolder}>
        <div className="dialog-content"><label>文件夹名称<input name="name" autoFocus required maxLength={80} /></label>
          {folderError && <p className="inline-error" role="alert">{folderError}</p>}</div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setFolderDialog(false)}>取消</button>
          <button className="pill primary">创建</button></footer>
      </form>
    </Modal>}
    {commandsDialog && <Modal title="快捷指令" dismiss={() => setCommandsDialog(false)}>
      <QuickCommands connected={Boolean(session)} insert={insertCommand} />
    </Modal>}
    {logs && logsOpen && <Modal wide title={logs.title} dismiss={() => setLogsOpen(false)}>
      <div className="log-modal"><LogViewer content={logs.content} /></div>
    </Modal>}
    {removal && <Modal title="移除 SSH 主机" dismiss={() => setRemoval(undefined)}>
      <div className="dialog-content"><p>移除「{removal.name}」的连接配置和已保存的凭据？</p></div>
      <footer className="dialog-actions"><button className="pill" onClick={() => setRemoval(undefined)}>取消</button><button className="pill danger" onClick={() => {
        void forgetHost(removal, true);
        setRemoval(undefined);
      }}>移除主机</button></footer>
    </Modal>}
    {prompt?.kind === "trust" && <Modal key={prompt.paneId} title="验证 SSH 主机指纹" dismiss={() => finishPrompt(false)}>
      <div className="dialog-content"><div className="verification"><ShieldCheck size={22} /><div><b>{prompt.host.hostname}:{prompt.host.port}</b><p>请与服务器提供的 SHA-256 主机密钥指纹核对。</p></div></div><code>{prompt.fingerprint}</code></div>
      <footer className="dialog-actions"><button className="pill" onClick={() => finishPrompt(false)}>取消</button><button className="pill primary" onClick={() => finishPrompt(true)}>信任并连接</button></footer>
    </Modal>}
    {prompt?.kind === "credential" && <CredentialPrompt key={prompt.paneId} prompt={prompt} done={finishPrompt} />}
    {notice && <div className="toast" role="status">{notice}<IconButton label="关闭提示" onClick={() => setNotice("")}><X size={15} /></IconButton></div>}
    {output && <Modal title={output.title} dismiss={() => setOutput(undefined)}><pre className="command-output">{output.content}</pre></Modal>}
    {help && <Modal title="关于 Kavro" dismiss={() => setHelp(false)}>
      <Updates updates={updates} />
    </Modal>}
  </div>;
}

const root = createRoot(document.getElementById("root")!);
void document.fonts.load('14px "JetBrains Mono Variable"').catch(() => undefined).then(() => root.render(<App />));
