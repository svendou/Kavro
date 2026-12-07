
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Activity, Box, ChevronDown, ChevronRight, CircleHelp, Folder, FolderOpen, Laptop, PanelLeft, PanelRight, Plus, Search, Server, ShieldCheck, SplitSquareHorizontal, SplitSquareVertical, SquareTerminal, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import { FileDock } from "./FileDock";
import type { DockMode } from "./FileDock";
import { Docker, Telemetry } from "./Inspector";
import { TerminalPane } from "./TerminalPane";
import { id, readHosts } from "./data";
import type { Connection, Host, WorkspaceTab } from "./data";
import "./style.css";

const localTab = (): WorkspaceTab => {
  const key = id();
  return { id: key, name: "本地终端", panes: [{ id: key }], direction: "row" };
};

function IconButton({ label, children, onClick, disabled, active }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
  return <button className={"icon" + (active ? " selected" : "")} type="button" title={label}
    aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>{children}</button>;
}

function Modal({ title, children, dismiss }: { title: string; children: ReactNode; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="modal" onCancel={(event) => { event.preventDefault(); dismiss(); }}>
    <header className="panel-header"><h2>{title}</h2><IconButton label="关闭对话框" onClick={dismiss}><X size={17} /></IconButton></header>
    {children}
  </dialog>;
}

function HostDialog({ initial, dismiss, save, connect, remove }: {
  initial: Host | null; dismiss: () => void; save: (host: Host) => void;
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
    else connect({ ...host, secret: String(data.get("secret") ?? "") });
  }
  return <Modal title={initial ? "SSH 主机" : "添加 SSH 主机"} dismiss={dismiss}>
    <form className="host-form" onSubmit={submit}>
      <div className="form-grid">
        <label>名称<input name="name" defaultValue={initial?.name} placeholder="例如 开发服务器" autoFocus /></label>
        <label>分组<input name="group" defaultValue={initial?.group} placeholder="服务器" /></label>
        <label>主机名或 IP<input name="hostname" defaultValue={initial?.hostname} placeholder="server.example.com" required autoCapitalize="off" /></label>
        <label>端口<input type="number" name="port" defaultValue={initial?.port ?? 22} min={1} max={65535} required /></label>
        <label>用户名<input name="username" defaultValue={initial?.username} placeholder="ubuntu" required /></label>
        <label>认证方式<select value={auth} onChange={(event) => setAuth(event.target.value)}><option value="password">密码</option><option value="key">SSH 私钥</option></select></label>
        {auth === "key" && <label className="form-wide">本机私钥路径<input name="keyFile" defaultValue={initial?.keyFile} placeholder="/home/user/.ssh/id_ed25519" required /></label>}
        <label className="form-wide">{auth === "key" ? "私钥密码（可选）" : "密码"}<input key={auth} type="password" name="secret" autoComplete="off" /></label>
      </div>
      <p className="muted form-note">连接密码和私钥密码仅用于当前会话。</p>
      <footer className="dialog-actions">
        {initial && <button type="button" className="pill danger" onClick={() => remove(initial)}>移除主机</button>}
        <span className="spacer" />
        <button className="pill" type="submit" value="save">保存主机</button>
        <button className="pill primary" type="submit" value="connect">保存并连接</button>
      </footer>
    </form>
  </Modal>;
}

function Assets({ hosts, selected, onPick, add, local }: {
  hosts: Host[]; selected?: string; onPick: (host: Host) => void; add: () => void; local: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const groups = new Map<string, Host[]>();
  const query = filter.trim().toLocaleLowerCase();
  for (const host of hosts) {
    if (query && ![host.name, host.hostname, host.group, host.username].some((value) => value.toLocaleLowerCase().includes(query))) continue;
    const group = groups.get(host.group) ?? [];
    group.push(host);
    groups.set(host.group, group);
  }
  return <aside className="island assets">
    <header className="panel-header"><div className="panel-title"><Server size={16} /><h2>服务器资产</h2></div><IconButton label="添加 SSH 主机" onClick={add}><Plus size={17} /></IconButton></header>
    <div className="asset-filter"><Search size={15} /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="搜索主机、IP 或分组" aria-label="搜索服务器资产" /></div>
    <div className="asset-list">
      <button className={"asset-row local" + (!selected ? " current" : "")} onClick={local}><Laptop size={16} /><span>本地终端</span><Plus size={13} /></button>
      {Array.from(groups, ([group, children]) => <section className="asset-group" key={group}>
        <button className="group-row" aria-expanded={!collapsed[group]} onClick={() => setCollapsed((value) => ({ ...value, [group]: !value[group] }))}>
          {collapsed[group] ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<Folder size={15} /><span>{group}</span><span className="group-count">{children.length}</span>
        </button>
        {!collapsed[group] && children.map((host) => <button key={host.id} className={"asset-row host" + (selected === host.id ? " current" : "")} onClick={() => onPick(host)}>
          <Server size={15} /><span><strong>{host.name}</strong><small className="mono">{host.username}@{host.hostname}</small></span>
        </button>)}
      </section>)}
      {!groups.size && <div className="assets-empty">
        <FolderOpen size={20} />
        <p>{query ? "没有匹配的主机" : "还没有 SSH 主机"}</p>
        {!query && <button className="text-action" onClick={add}>添加第一台主机</button>}
      </div>}
    </div>
    <footer className="asset-footer"><span>{hosts.length} 台主机</span><span>本机配置</span></footer>
  </aside>;
}

function App() {
  const [hosts, setHosts] = useState(readHosts);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => [localTab()]);
  const [active, setActive] = useState(() => tabs[0].id);
  const [page, setPage] = useState<"terminal" | "docker">("terminal");
  const [dock, setDock] = useState<DockMode>("split");
  const [showAssets, setShowAssets] = useState(() => window.innerWidth >= 1020);
  const [showMetrics, setShowMetrics] = useState(() => window.innerWidth >= 1150);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [hostDialog, setHostDialog] = useState<Host | null | undefined>();
  const [output, setOutput] = useState<{ title: string; content: string }>();
  const [checking, setChecking] = useState<{ host: Host; fingerprint: string; finish: (allowed: boolean) => void }>();
  const [help, setHelp] = useState(false);
  const tab = tabs.find((tab) => tab.id === active);
  const session = tab?.host ? tab.panes.find((pane) => online[pane.id])?.id ?? null : null;

  useEffect(() => { localStorage.setItem("kavro-hosts", JSON.stringify(hosts)); }, [hosts]);
  const onPath = useCallback((key: string, path: string) => setPaths((current) => current[key] === path ? current : { ...current, [key]: path }), []);
  const onStatus = useCallback((key: string, value: boolean) => setOnline((current) => ({ ...current, [key]: value })), []);
  const checks = useRef<{ host: Host; fingerprint: string; finish: (allowed: boolean) => void }[]>([]);
  const trust = useCallback((host: Host, fingerprint: string) => new Promise<boolean>((finish) => {
    const request = { host, fingerprint, finish };
    checks.current.push(request);
    if (checks.current.length === 1) setChecking(request);
  }), []);

  function saveHost(host: Host) {
    setHosts((current) => [...current.filter((entry) => entry.id !== host.id), host]);
    setHostDialog(undefined);
  }
  function trustAnswer(allowed: boolean) {
    if (!checking) return;
    if (allowed) {
      setHosts((current) => current.map((host) =>
        host.id === checking.host.id && host.hostname === checking.host.hostname && host.port === checking.host.port
          ? { ...host, fingerprint: checking.fingerprint } : host));
    }
    checking.finish(allowed);
    checks.current.shift();
    setChecking(checks.current[0]);
  }
  function activate(tab: WorkspaceTab) {
    setTabs((current) => [...current, tab]);
    setActive(tab.id);
    setPage("terminal");
    setDock((current) => current === "full" ? "split" : current);
  }
  function openSSH(connection: Connection) {
    const { secret: _secret, ...host } = connection;
    saveHost(host);
    const key = id();
    activate({ id: key, name: host.name, host, panes: [{ id: key, host: connection }], direction: "row" });
  }
  function closeTab(key: string) {
    const index = tabs.findIndex((value) => value.id === key);
    const remaining = tabs.filter((value) => value.id !== key);
    setTabs(remaining);
    if (active === key) setActive(remaining[Math.max(0, index - 1)]?.id ?? "");
  }
  function split(direction: "row" | "column") {
    if (!tab || (tab.host && !session)) return;
    const pane = { id: id(), source: session ?? undefined };
    setTabs((current) => current.map((entry) => entry.id === tab.id ? { ...entry, panes: [...entry.panes, pane], direction } : entry));
  }
  function closePane(key: string) {
    if (!tab || tab.panes.length === 1) return;
    setTabs((current) => current.map((entry) => entry.id === tab.id ? { ...entry, panes: entry.panes.filter((pane) => pane.id !== key) } : entry));
  }
  function openContainer(container: string, name: string) {
    if (!session || !tab?.host) return;
    const key = id();
    activate({ id: key, name, host: tab.host, panes: [{ id: key, source: session, container }], direction: "row" });
  }
  const switchFiles = () => { setPage("terminal"); setDock((current) => current === "full" ? "split" : "full"); };
  const showOutput = (title: string, content: string) => setOutput({ title, content });

  return <div className="app">
    <header className="app-header">
      <div className="brand"><span className="brand-mark"><SquareTerminal size={20} /></span><h1>Kavro</h1></div>
      <nav className="workspaces" aria-label="工作区">
        <button className={page === "terminal" ? "active" : ""} onClick={() => setPage("terminal")}><SquareTerminal size={16} />终端工作台</button>
        <button className={page === "docker" ? "active" : ""} onClick={() => setPage("docker")}><Box size={16} />Docker</button>
      </nav>
      <div className="app-actions"><IconButton label="显示或隐藏服务器资产" active={showAssets} onClick={() => setShowAssets((value) => !value)}><PanelLeft size={17} /></IconButton>
        <IconButton label="显示或隐藏主机监控" active={showMetrics} onClick={() => setShowMetrics((value) => !value)}><PanelRight size={17} /></IconButton></div>
    </header>
    <div className="app-body">
      <nav className="rail" aria-label="快捷导航">
        <div><IconButton label="终端工作台" active={page === "terminal" && dock !== "full"} onClick={() => { setPage("terminal"); if (dock === "full") setDock("split"); }}><SquareTerminal size={20} /></IconButton>
          <IconButton label="Xftp 文件传输" active={page === "terminal" && dock === "full"} onClick={switchFiles}><FolderOpen size={20} /></IconButton>
          <IconButton label="Docker" active={page === "docker"} onClick={() => setPage("docker")}><Box size={20} /></IconButton>
          <IconButton label="主机监控" active={showMetrics} onClick={() => setShowMetrics((value) => !value)}><Activity size={20} /></IconButton></div>
        <IconButton label="关于 Kavro" onClick={() => setHelp(true)}><CircleHelp size={20} /></IconButton>
      </nav>
      <div className={`desk ${showAssets ? "with-assets" : ""} ${showMetrics ? "with-inspector" : ""}`}>
        {showAssets && <Assets hosts={hosts} selected={tab?.host?.id} onPick={setHostDialog} add={() => setHostDialog(null)} local={() => activate(localTab())} />}
        <main className="workbench">
          <div className="terminal-space" hidden={page !== "terminal" || dock === "full"}>
            <section className="island terminal-island" aria-label="终端工作区">
              <header className="terminal-tabs">
                <div role="tablist" aria-label="终端会话" className="tab-list">
                  {tabs.map((entry) => <div className={entry.id === active ? "tab active" : "tab"} key={entry.id}>
                    <button role="tab" aria-selected={entry.id === active} title={entry.name} onClick={() => setActive(entry.id)}><SquareTerminal size={15} /><span>{entry.name}</span></button>
                    <IconButton label={`关闭 ${entry.name}`} onClick={() => closeTab(entry.id)}><X size={13} /></IconButton>
                  </div>)}
                </div>
                <IconButton label="新建本地终端" onClick={() => activate(localTab())}><Plus size={17} /></IconButton>
              </header>
              <div className="terminal-toolbar">
                <div className="breadcrumb"><span>{tab?.host?.group ?? "本机"}</span><ChevronRight size={13} /><strong>{tab?.name ?? "终端"}</strong>
                  {session && paths[session] && <><ChevronRight size={13} /><span className="mono">{paths[session]}</span></>}</div>
                <div className="panel-actions">
                  <IconButton label="左右分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("row")}><SplitSquareHorizontal size={16} /></IconButton>
                  <IconButton label="上下分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("column")}><SplitSquareVertical size={16} /></IconButton>
                </div>
              </div>
              <div className="terminals">
                {!tabs.length && <div className="inline-empty"><SquareTerminal size={24} /><button className="pill primary" onClick={() => activate(localTab())}>新建本地终端</button></div>}
                {tabs.map((entry) => <div key={entry.id} hidden={entry.id !== active} className={"pane-set " + entry.direction}>
                  {entry.panes.map((pane, index) => <div className="pane-slot" key={pane.id}>
                    {entry.panes.length > 1 && <div className="pane-label"><span>分屏 {index + 1}</span><IconButton label={`关闭分屏 ${index + 1}`} onClick={() => closePane(pane.id)}><X size={13} /></IconButton></div>}
                    <TerminalPane pane={pane} onPath={onPath} onStatus={onStatus} trust={trust} />
                  </div>)}
                </div>)}
              </div>
            </section>
          </div>
          <div className={`dock-space ${dock}`} hidden={page !== "terminal"}><FileDock mode={dock} setMode={setDock} session={session} cwd={session ? paths[session] : undefined} /></div>
          {page === "docker" && <Docker session={session} openContainer={openContainer} showOutput={showOutput} />}
        </main>
        {showMetrics && <aside className="inspector"><Telemetry session={session} /><Docker session={session} compact openContainer={openContainer} showOutput={showOutput} /></aside>}
      </div>
    </div>
    <footer className="app-footer"><span><i className={session ? "connected" : ""} />{session ? "SSH 已连接" : tab?.host ? "SSH 未连接" : "本地工作区"}</span><span className="mono">{tab?.host ? `${tab.host.username}@${tab.host.hostname}:${tab.host.port}` : "Kavro v0.1.3"}</span></footer>
    {hostDialog !== undefined && <HostDialog initial={hostDialog} dismiss={() => setHostDialog(undefined)} save={saveHost} connect={openSSH} remove={(host) => {
      if (!window.confirm(`移除「${host.name}」的连接配置？`)) return;
      setHosts((current) => current.filter((item) => item.id !== host.id));
      setHostDialog(undefined);
    }} />}
    {checking && <Modal title="验证 SSH 主机指纹" dismiss={() => trustAnswer(false)}>
      <div className="dialog-content"><div className="verification"><ShieldCheck size={22} /><div><b>{checking.host.hostname}:{checking.host.port}</b><p>请与服务器提供的 SHA-256 主机密钥指纹核对。</p></div></div><code>{checking.fingerprint}</code></div>
      <footer className="dialog-actions"><button className="pill" onClick={() => trustAnswer(false)}>取消</button><button className="pill primary" onClick={() => trustAnswer(true)}>信任并连接</button></footer>
    </Modal>}
    {output && <Modal title={output.title} dismiss={() => setOutput(undefined)}><pre className="command-output">{output.content}</pre></Modal>}
    {help && <Modal title="关于 Kavro" dismiss={() => setHelp(false)}><div className="dialog-content"><p>Kavro v0.1.3</p><p>本地终端与 SSH 工作台，提供 SFTP 文件传输、Linux 主机监控和 Docker 管理。</p></div></Modal>}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
