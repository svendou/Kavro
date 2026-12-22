import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, Dispatch, FormEvent, SetStateAction } from "react";
import { Activity, CheckCircle2, Copy, Database, FolderPlus, ChevronDown, ChevronRight, ChevronUp, Command as CommandIcon, Files, FolderOpen, Maximize2, Minus, PanelLeft, Plus, Radio, Search, Server, Settings, ShieldCheck, SplitSquareHorizontal, SplitSquareVertical, SquareTerminal, Zap, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import { FileDock } from "./FileDock";
const DatabaseWorkspace = lazy(() => import("./DatabaseWorkspace").then((m) => ({ default: m.DatabaseWorkspace })));
import type { DockMode } from "./FileDock";

import { ClearDisplayIcon, ScriptIcon, TextEditorIcon } from "./ToolbarIcons";
import type { LogTarget } from "./DockerLogs";
import { tabDisplayNames } from "./tabDisplayNames";
import type { BroadcastInput, TerminalTool } from "./TerminalPane";
import type { ScriptType } from "./scriptType";
import { assetFolderDragType, groupPrefix, hasDesktop, hostDragType, hostPrefix, id, message, readGroups, readHosts, request, rootGroup, writeHost } from "./data";
import { snapshot, rebuild } from "./workspaceSnapshot";
import { Pin } from "lucide-react";
import type { Auth, Connection, Host, OpenResult, Pane, WorkspaceTab } from "./data";
import { ActionMenu, DockerIcon, EmptyCard, folderDrop, FolderIcon, folderPlacement, IconButton, menuKeyPosition, Modal, moveByPointer, rowInsertion, SelectField } from "./ui";
import type { InsertSide, MenuItem } from "./ui";
import { folderTree } from "./folders";
import type { Folder, MoveFolder } from "./folders";
import { boundsStyle, changeSplit, paneStyle, remapSplit, resizeSplit, splitLayout } from "./splits";
import type { Direction } from "./splits";
import { Resizer } from "./Resizer";
import { PasswordInput } from "./PasswordInput";

import type { PrepareScript } from "./ShortcutDialog";
import { findRunnableShortcut } from "./shortcuts";
import type { Command } from "./shortcuts";
import type { ShortcutCreation } from "./QuickCommands";
import { quoteCommandArgument } from "./commandParameters";
import { AssetsOverview, useAssetLatency } from "./AssetsOverview";
import { activeTerminalPalette, terminalBaseColor, availableTerminalShortcut, clampSize, isLinux, isMac, keyChord, palettes, preferenceKey, readPreferences, terminalShortcut } from "./preferences";
import type { Preferences } from "./preferences";
import { UpdateNotice, useUpdates } from "./Updates";
import { commitConfig, initConfig, updateConfig } from "./settings";
import { localCalendarDate, rollExpiry } from "./expiry";
import type { ExpiryRenewal } from "./expiry";
import { useAutomaticSync } from "./automaticSync";
import { useWindowSizing } from "./windowSizing";

const QuickCommands = lazy(() => import("./QuickCommands").then(m => ({ default: m.QuickCommands })));
const Telemetry = lazy(() => import("./Inspector").then(m => ({ default: m.Telemetry })));
const Docker = lazy(() => import("./Inspector").then(m => ({ default: m.Docker })));
const TerminalPane = lazy(() => import("./TerminalPane").then((m) => ({ default: m.TerminalPane })));
const DockerLogs = lazy(() => import("./DockerLogs").then((m) => ({ default: m.DockerLogs })));
const ShortcutDialog = lazy(() => import("./ShortcutDialog").then((m) => ({ default: m.ShortcutDialog })));
const CommandPalette = lazy(() => import("./CommandPalette").then((m) => ({ default: m.CommandPalette })));
const SshImport = lazy(() => import("./SshImport").then((m) => ({ default: m.SshImport })));
const PreferencesDialog = lazy(() => import("./PreferencesDialog").then((m) => ({ default: m.PreferencesDialog })));
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource-variable/fira-code";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "./terminalFonts.css";
import "./style.css";

const desktopWindow = hasDesktop ? getCurrentWindow() : undefined;
const systemTitleBar = !!desktopWindow && isLinux;
const macTitleBar = !!desktopWindow && isMac;
const customTitleBar = !!desktopWindow && /Windows/i.test(navigator.userAgent);
const initialProfile = (window as Window & { kavroInitialHost?: string }).kavroInitialHost;

function orderedPanes(tab: WorkspaceTab, panes = splitLayout(tab.tree).panes) {
  return [...tab.panes].sort((first, second) =>
    panes[first.id].top - panes[second.id].top || panes[first.id].left - panes[second.id].left);
}

function sameSshHost(current: Host | undefined, saved: Host) {
  return current?.id === saved.id && current.hostname === saved.hostname
    && current.port === saved.port && current.username === saved.username
    && current.fingerprint === saved.fingerprint && current.keyFile === saved.keyFile
    && Boolean(current.agent) === Boolean(saved.agent);
}

function sshTab(host: Connection): WorkspaceTab {
  const { secret: _secret, remember: _remember, previousFingerprint: _previous, ...profile } = host;
  const key = id();
  return { id: key, name: host.name, host: profile, panes: [{ id: key, host }], tree: key, focusedPaneId: key };
}

function localTab(): WorkspaceTab {
  const key = id();
  return { id: key, name: "本地终端", panes: [{ id: key, local: true }], tree: key, focusedPaneId: key };
}

function HostDialog({ initial, group, folders, ssh, dismiss, save, test }: {
  initial: Host | null; group?: string; folders: Folder[]; ssh: Preferences["ssh"]; dismiss: () => void; save: (host: Host) => void;
  test: (host: Connection) => Promise<string | undefined>;
}) {
  const [expiresAt, setExpiresAt] = useState(initial?.expiresAt ?? "");
  const [expiryPeriod, setExpiryPeriod] = useState<"off" | ExpiryRenewal["period"]>(initial?.expiryRenewal?.period ?? "off");
  const [selectedGroup, setSelectedGroup] = useState(initial?.group || group || rootGroup);
  const tree = folderTree(folders);
  const groupOptions = [{ value: rootGroup, label: "未分组" },
    ...tree.descendants().map(({ id, name }) => ({ value: id, label: name, title: tree.label(id), depth: tree.lineage(id).length - 1 }))];
  const [keyFile, setKeyFile] = useState(initial?.agent ? "" : initial?.keyFile ?? "");
  const [agentKeyFile, setAgentKeyFile] = useState(initial?.agent ? initial.keyFile ?? "" : "");
  const [auth, setAuth] = useState(initial?.agent ? "agent" : initial?.keyFile ? "key" : "password");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<number>();
  const [profile] = useState(() => initial?.id ?? id());
  const verified = useRef<{ hostname: string; port: number; fingerprint?: string }>(undefined);
  async function submit(form: HTMLFormElement, testing = false) {
    if (pending) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const hostname = value("hostname");
    const port = Number(value("port"));
    const username = value("username");
    if (!hostname || !username) return;
    const host: Host = {
      id: profile, name: value("name") || hostname, hostname, port, username,
      group: groupOptions.some((option) => option.value === selectedGroup) ? selectedGroup : rootGroup,
      order: initial?.group === selectedGroup ? initial.order : undefined,
      createdAt: initial?.createdAt,
      expiresAt: expiresAt || undefined,
      expiryRenewal: expiresAt && expiryPeriod !== "off" ? {
        period: expiryPeriod,
        anchor: initial?.expiresAt === expiresAt && initial.expiryRenewal?.period === expiryPeriod
          ? initial.expiryRenewal.anchor : expiresAt,
      } : undefined,
      note: value("note") || undefined,
      keyFile: auth === "password" ? undefined : value("keyFile") || undefined,
      agent: auth === "agent" || undefined,
      fingerprint: verified.current?.hostname === hostname && verified.current.port === port ? verified.current.fingerprint
        : initial?.hostname === hostname && initial.port === port ? initial.fingerprint : undefined,
    };
    const secret = String(data.get("secret") ?? "") || undefined;
    setPending(true);
    setError(undefined);
    setSuccess(undefined);
    try {
      if (testing) {
        const fingerprint = await test({ ...host, secret });
        verified.current = { hostname, port, fingerprint };
        setSuccess(performance.now());
      } else {
        if (secret !== undefined && data.has("remember")) {
          await request("save_ssh_credential", { profile, identity: host, secret });
        }
        save(host);
      }
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(false);
    }
  }
  return <Modal title={initial ? "SSH 主机" : "添加 SSH 主机"} dismiss={() => { if (!pending) dismiss(); }}>
    <form className="host-form fixed-form" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }} onChange={() => { setError(undefined); setSuccess(undefined); }}>
      <div className="form-contents">
      <fieldset className="form-grid" disabled={pending}>
        <label>名称<input name="name" defaultValue={initial?.name} placeholder="例如 开发服务器" data-modal-focus /></label>
        <div className="auth-field"><span>分组</span><SelectField label="分组" value={selectedGroup}
          options={groupOptions} change={setSelectedGroup} /></div>
        <label>主机名或 IP<input name="hostname" defaultValue={initial?.hostname} placeholder="server.example.com" required autoCapitalize="off" spellCheck={false} /></label>
        <label>端口<input type="number" name="port" defaultValue={initial?.port ?? ssh.port} min={1} max={65535} required /></label>
        <label>用户名<input name="username" defaultValue={initial?.username ?? ssh.username} required /></label>
        <div className="auth-field"><span id="ssh-auth-label">认证方式</span>
          <div className="auth-options" role="group" aria-labelledby="ssh-auth-label">
            <label><input type="radio" name="auth" checked={auth === "password"} onChange={() => setAuth("password")} /><span>密码</span></label>
            <label><input type="radio" name="auth" checked={auth === "key"} onChange={() => setAuth("key")} /><span>私钥</span></label>
            <label><input type="radio" name="auth" checked={auth === "agent"} onChange={() => setAuth("agent")} /><span>Agent</span></label>
          </div>
        </div>
        {auth !== "password" && <div className="form-wide settings-field"><label htmlFor="ssh-key-path">{auth === "agent" ? "指定 Agent 公钥（可选）" : "本机私钥路径"}</label>
          <div className="path-input"><input id="ssh-key-path" name="keyFile" value={auth === "agent" ? agentKeyFile : keyFile}
            onChange={(event) => (auth === "agent" ? setAgentKeyFile : setKeyFile)(event.target.value)}
            placeholder={auth === "agent" ? "~/.ssh/id_ed25519.pub" : "~/.ssh/id_ed25519"} required={auth === "key"} />
            <button type="button" className="pill" onClick={() => void request<string | null>("pick_local_path", { directory: false })
              .then((path) => { if (path) { (auth === "agent" ? setAgentKeyFile : setKeyFile)(path); setError(undefined); } })
              .catch((failure) => setError(message(failure)))}>浏览…</button>
          </div></div>}
        {auth !== "agent" && <PasswordInput key={auth} label={auth === "key" ? "私钥密码（可选）" : "密码"} host={!initial?.agent && auth === (initial?.keyFile ? "key" : "password") ? initial : null} />}
        <details className="form-wide host-metadata" open={initial?.note || initial?.expiresAt ? true : undefined}>
          <summary>备注与到期时间</summary>
          <div>
            <label>到期时间<input type="date" value={expiresAt} onChange={(event) => {
              setExpiresAt(event.target.value);
              if (!event.target.value) setExpiryPeriod("off");
            }} /></label>
            <div className="auth-field"><span>到期日自动顺延</span>
              <SelectField label="到期日自动顺延" value={expiryPeriod} disabled={!expiresAt} change={setExpiryPeriod}
                options={[{ value: "off", label: "关闭" }, { value: "monthly", label: "每月" }, { value: "yearly", label: "每年" }]} />
            </div>
            <label className="form-wide">备注<input name="note" maxLength={240} defaultValue={initial?.note} /></label>
          </div>
        </details>
      </fieldset>
      {auth !== "agent" && <label className="checkbox form-note"><input type="checkbox" name="remember" defaultChecked disabled={pending} />将输入的凭据保存到系统凭据库</label>}
      {error && <p role="alert" className="connection-feedback inline-error">{error}</p>}
      </div>
      <footer className="dialog-actions host-actions">
        <button className="pill" type="button" disabled={pending} onClick={(event) => {
          const form = event.currentTarget.form;
          if (form?.reportValidity()) void submit(form, true);
        }}>{pending ? "处理中…" : "测试连接"}</button>
        <span className="spacer" />
        {success !== undefined && <span key={success} className="connection-toast" role="status" onAnimationEnd={() => setSuccess(undefined)}>
          <CheckCircle2 size={15} />连接成功
        </span>}
        <button className="pill primary" type="submit" disabled={pending}>保存主机</button>
      </footer>
    </form>
  </Modal>;
}

function Assets({ hosts, folders, selected, connectedCounts, transferring, expandedFolders, setExpandedFolders, onPick, onCopyHost, actions,
  add, addFolder, renameFolder, deleteFolder, moveFolder, moveHost, collapse, openSync }: {
  hosts: Host[]; folders: Folder[]; selected?: string; connectedCounts: ReadonlyMap<string, number>; transferring: ReadonlySet<string>;
  expandedFolders: Record<string, boolean>; setExpandedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
  onPick: (host: Host) => void; onCopyHost: (host: Host) => void; actions: (host: Host) => MenuItem[];
  add: (group?: string) => void; addFolder: (parent?: string) => void; collapse: () => void; openSync: () => void;
  renameFolder: (group: string) => void; deleteFolder: (group: string) => void;
  moveFolder: MoveFolder; moveHost: (profile: string, group: string, target?: { id: string; side: InsertSide }) => void;
}) {
  const [context, setContext] = useState<{ id?: string; group?: string; x: number; y: number; opener?: HTMLButtonElement }>();
  const [filter, setFilter] = useState("");
  const tree = folderTree(folders);
  const groups = new Map<string, Host[]>();
  const empty = !hosts.length && !folders.length;
  const query = filter.trim().toLocaleLowerCase();
  for (const host of hosts) {
    if (query && ![host.name, host.hostname, host.username, tree.label(host.group)]
      .some((value) => value.toLocaleLowerCase().includes(query))) continue;
    const group = groups.get(host.group) ?? [];
    group.push(host);
    groups.set(host.group, group);
  }
  const folderCounts = new Map<string, number>();
  for (const folder of tree.descendants().reverse()) {
    const count = tree.children(folder.id).reduce(
      (total, child) => total + (folderCounts.get(child.id) ?? 0),
      groups.get(folder.id)?.length ?? 0,
    );
    folderCounts.set(folder.id, count);
  }
  const ungrouped = groups.get(rootGroup) ?? [];
  const visible = new Set<string>();
  if (query) {
    for (const folder of folders) {
      if (groups.has(folder.id) || tree.label(folder.id).toLocaleLowerCase().includes(query)) {
        for (const ancestor of tree.lineage(folder.id)) visible.add(ancestor.id);
      }
    }
  }
  const noMatches = !ungrouped.length && !(query ? visible.size : folders.length);
  function hostRow(host: Host) {
    const sessionCount = connectedCounts.get(host.id) ?? 0;
    const isConnected = sessionCount > 0;
    return <div key={host.id} className={"asset-row host" + (selected === host.id ? " current" : "")}
      {...rowInsertion(hostDragType, host.id, (profile, side) => moveHost(profile, host.group, { id: host.id, side }))}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setContext({ id: host.id, x: event.clientX, y: event.clientY });
      }}>
      <button className="host-open" type="button" aria-keyshortcuts="Shift+F10"
        onKeyDown={(event) => {
          const position = menuKeyPosition(event);
          if (position) setContext({ ...position, id: host.id });
        }}
        {...moveByPointer(hostDragType, host.id)}
        onClick={(event) => { if (event.detail === 0) onPick(host); }}
        onDoubleClick={() => onPick(host)}
        title={host.name + " · " + host.username + "@" + host.hostname + ":" + host.port + "（双击新建会话）"}>
        <span className={"host-badge" + (isConnected ? " connected" : "")} aria-hidden="true">
          <Server size={13} />
        </span>
        <span className="host-meta">
          <strong>{host.name}</strong>
          <small className="host-endpoint mono">{host.username}@{host.hostname}</small>
        </span>
        {transferring.has(host.id) && <Files size={12} className="transfer-active" role="img" aria-label="传输中" />}
        {isConnected && <span className="host-live" role="img" aria-label={`已连接 ${sessionCount} 个会话`} title={`已连接 ${sessionCount} 个会话`}>
          <i className="status-dot connected" aria-hidden="true" />
          {sessionCount > 1 && <span className="mono">{sessionCount}</span>}
        </span>}
      </button>
      <button type="button" className="icon host-copy" aria-label={"复制 " + host.hostname} title={"复制地址 " + host.hostname}
        onClick={(event) => { event.stopPropagation(); onCopyHost(host); }}><Copy size={13} /></button>
      <ActionMenu label={host.name + " 操作"} context={context?.id === host.id ? context : undefined}
        restoreFocus={() => context?.opener?.focus()}
        onDismiss={() => setContext((current) => current?.id === host.id ? undefined : current)} items={actions(host)} />
    </div>;
  }
  function folderRow(folder: Folder) {
    const { id: group, name } = folder;
    if (query && !visible.has(group)) return null;
    const children = groups.get(group) ?? [];
    const count = folderCounts.get(group) ?? 0;
    const subfolders = tree.children(group);
    const expanded = Boolean(query) || expandedFolders[group] === true;
    return <section className="asset-group" key={group}>
        <div className="asset-folder" onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setContext({ group, x: event.clientX, y: event.clientY, opener: event.currentTarget.querySelector<HTMLButtonElement>(".group-row") ?? undefined });
        }} {...folderDrop(hostDragType, (profile) => moveHost(profile, group),
          folderPlacement(assetFolderDragType, tree, group, moveFolder))}>
          <button className="group-row" type="button" aria-expanded={expanded} {...moveByPointer(assetFolderDragType, group)} aria-keyshortcuts="Shift+F10"
            title={name + " · 右键操作"} onKeyDown={(event) => {
              const position = menuKeyPosition(event);
              if (position) setContext({ ...position, group });
            }} onClick={() => {
              setContext(undefined);
              setExpandedFolders((value) => ({ ...value, [group]: !value[group] }));
            }}>
            <ChevronRight className="group-caret" size={14} /><FolderIcon /><span className="group-name">{name}</span>
            <span className="group-count" title={count + " 台主机（含子文件夹）"}>{count}</span>
          </button>
          <ActionMenu label={name + " 操作"} contextOnly context={context?.group === group ? context : undefined}
            restoreFocus={() => context?.opener?.focus()} onDismiss={() => setContext((current) => current?.group === group ? undefined : current)} items={[
            { label: "新建主机", action: () => add(group) },
            { label: "新建子文件夹", action: () => {
              setExpandedFolders((value) => ({ ...value, [group]: true }));
              addFolder(group);
            } },
            { label: "重命名文件夹", action: () => renameFolder(group) },
            { label: "删除文件夹", danger: true, action: () => deleteFolder(group) },
          ]} />
        </div>
        {expanded && (children.length > 0 || subfolders.length > 0) &&
          <div className="folder-children" {...folderDrop(hostDragType, (profile) => moveHost(profile, group))}>
            {subfolders.map(folderRow)}{children.map(hostRow)}
          </div>}
      </section>;
  }
  return <aside className="island assets">
    <header className="panel-header" {...folderDrop(hostDragType, (profile) => moveHost(profile, rootGroup),
      folderPlacement(assetFolderDragType, tree, undefined, moveFolder, true))}><div className="panel-title"><Server size={16} /><h2>资产列表</h2></div><div className="panel-actions"><IconButton label="新建文件夹" onClick={() => addFolder()}><FolderPlus size={15} /></IconButton><IconButton label="添加 SSH 主机" onClick={() => add()}><Plus size={17} /></IconButton><IconButton label="收起资产列表" onClick={collapse}><PanelLeft size={16} /></IconButton></div></header>
    {!empty && <div className="asset-filter"><Search size={15} /><input value={filter} onChange={(event) => { setFilter(event.target.value); setContext(undefined); }} placeholder="搜索主机、IP 或分组" aria-label="搜索资产列表" /></div>}
    <div className={"asset-list" + (noMatches ? " is-empty" : "")}
      {...folderDrop(hostDragType, (profile) => moveHost(profile, rootGroup))} onContextMenu={(event) => {
      event.preventDefault();
      setContext({ x: event.clientX, y: event.clientY });
    }}>
      <ActionMenu label="资产列表操作" contextOnly context={context && !context.id && !context.group ? context : undefined}
        onDismiss={() => setContext((current) => current && !current.id && !current.group ? undefined : current)} items={[
        { label: "新建文件夹", action: () => addFolder() },
        { label: "新建 SSH 连接", action: () => add() },
      ]} />
      {ungrouped.map(hostRow)}
      {tree.children().map(folderRow)}
      {noMatches && (query ? <EmptyCard icon={<Search size={18} />} title="没有匹配的主机">
        <button type="button" className="pill" onClick={() => setFilter("")}>清空搜索</button>
      </EmptyCard> : <EmptyCard icon={<Server size={20} />} title="尚未添加 SSH 主机">
        <button type="button" className="pill primary" onClick={() => add()}>添加第一台主机</button>
        <button type="button" className="pill" onClick={openSync}>从 GitHub 恢复</button>
      </EmptyCard>)}
    </div>
  </aside>;
}

type Prompt =
  | { kind: "trust"; paneId: string; host: Host; fingerprint: string; changed?: boolean; finish: (value: boolean) => void }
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

type BroadcastTarget = { id: string; name: string; path?: string; online: boolean; current: boolean };

function BroadcastDialog({ panes, dismiss, apply }: {
  panes: BroadcastTarget[];
  dismiss: () => void;
  apply: (paneIds: string[]) => void;
}) {
  const [selected, setSelected] = useState(() => new Set(panes.filter((pane) => pane.online && pane.current).map((pane) => pane.id)));
  const online = panes.filter((pane) => pane.online);
  const targets = online.filter((pane) => selected.has(pane.id));
  return <Modal title="终端广播" dismiss={dismiss}>
    <div className="dialog-content">
      {panes.length > 0 && <fieldset className="broadcast-targets">
        <legend>广播会话</legend>
        {online.length > 1 && <label className="broadcast-all">
          <input type="checkbox" checked={targets.length === online.length} onChange={(event) =>
            setSelected(new Set(event.target.checked ? online.map((pane) => pane.id) : []))} />
          <span>全选在线终端</span>
        </label>}
        {panes.map((pane) => <label key={pane.id}>
          <input type="checkbox" checked={selected.has(pane.id)} disabled={!pane.online}
            onChange={(event) => {
              const next = new Set(selected);
              if (event.target.checked) next.add(pane.id); else next.delete(pane.id);
              setSelected(next);
            }} />
          <span title={pane.name}>{pane.name}{pane.current ? "（当前）" : ""}</span>
          <small className="mono" title={pane.path}>{pane.online ? pane.path ?? "" : "未连接"}</small>
        </label>)}
      </fieldset>}
      {online.length >= 2 && <p className="muted">在任一已选终端输入时，其他已选终端会同步接收键入、粘贴和回车。</p>}
    </div>
    <footer className="dialog-actions">
      <button type="button" className="pill" onClick={dismiss}>取消</button>
      <button type="button" className="pill primary" disabled={targets.length < 2}
        onClick={() => apply(targets.map((pane) => pane.id))}>
        开启广播{targets.length >= 2 ? "（" + targets.length + "）" : ""}
      </button>
    </footer>
  </Modal>;
}

function readLayout() {
  const defaults = { left: 235, right: 290, dock: 315, showMetrics: false, showMonitorSummary: true };
  try {
    const stored = JSON.parse(localStorage.getItem("kavro-layout") ?? "{}");
    return {
      left: Number.isFinite(stored.left) ? Math.min(380, Math.max(175, stored.left)) : defaults.left,
      right: Number.isFinite(stored.right) ? Math.min(420, Math.max(220, stored.right)) : defaults.right,
      showMetrics: stored.showMetrics === true,
      showMonitorSummary: stored.showMonitorSummary !== false,
      dock: Number.isFinite(stored.dock) ? Math.min(600, Math.max(160, stored.dock)) : defaults.dock,
    };
  } catch {
    return defaults;
  }
}

function App() {
  const [hosts, setHosts] = useState(readHosts);
  const [folders, setFolders] = useState(readGroups);
  const assetTree = useMemo(() => folderTree(folders), [folders]);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => {
    const host = hosts.find((host) => host.id === initialProfile);
    return host ? [sshTab(host)] : [];
  });
  const [tabContext, setTabContext] = useState<{ id: string; x: number; y: number }>();
  const [renameTab, setRenameTab] = useState<WorkspaceTab>();
  const [active, setActive] = useState(() => tabs[0]?.id ?? "");
  const [page, setPage] = useState<"assets" | "terminal" | "docker" | "database">(() => tabs.length ? "terminal" : "assets");
  const assetSearch = useRef<HTMLInputElement>(null);
  const assetLatency = useAssetLatency();
  const [remoteDock, setRemoteDock] = useState<DockMode>("collapsed");
  const [localDock, setLocalDock] = useState<DockMode>("collapsed");
  const [flightDrop, setFlightDrop] = useState(false);
  const [refreshFiles, setRefreshFiles] = useState(0);
  const [transferring, setTransferring] = useState<ReadonlySet<string>>(new Set());
  const onTransferActivity = useCallback((serverId: string, active: boolean) => {
    setTransferring((current) => {
      const next = new Set(current);
      if (active) next.add(serverId);
      else next.delete(serverId);
      return next;
    });
  }, []);
  const [layout, setLayout] = useState(readLayout);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastIds, setBroadcastIds] = useState<string[]>([]);
  const broadcastReceivers = useRef(new Map<string, (input: BroadcastInput) => void>());
  const broadcastRoutes = useRef<readonly string[]>([]);
  const registerBroadcastReceiver = useCallback((paneId: string, receive: (input: BroadcastInput) => void) => {
    broadcastReceivers.current.set(paneId, receive);
    return () => { broadcastReceivers.current.delete(paneId); };
  }, []);
  const forwardTerminalInput = useCallback((source: string, input: BroadcastInput) => {
    const receivers = broadcastRoutes.current;
    if (!receivers.includes(source) || !broadcastReceivers.current.has(source)) return false;
    let forwarded = false;
    for (const paneId of receivers) {
      const receive = paneId === source ? undefined : broadcastReceivers.current.get(paneId);
      if (!receive) continue;
      receive(input);
      forwarded = true;
    }
    return forwarded;
  }, []);
  const [tool, setTool] = useState<TerminalTool & { pane: string }>();
  useEffect(() => {
    if (desktopWindow && desktopWindow.label !== "main") return;
    const timer = setTimeout(() => updateConfig({ "kavro-layout": layout }), 250);
    return () => clearTimeout(timer);
  }, [layout]);
  const hasAssets = hosts.length > 0 || folders.length > 0;
  const [showLeftPane, setShowLeftPane] = useState(hasAssets);
  const [databaseSidebar, setDatabaseSidebar] = useState<HTMLDivElement | null>(null);
  const [expandedAssetFolders, setExpandedAssetFolders] = useState<Record<string, boolean>>({});
  const [expandedCommandFolders, setExpandedCommandFolders] = useState<Record<string, boolean>>({});
  useEffect(() => { if (hasAssets) setShowLeftPane(true); }, [hasAssets]);
  const toggleMetrics = useCallback(() => setLayout((value) => ({ ...value, showMetrics: !value.showMetrics })), []);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const reconnectAttempts = useRef(new Map<string, number>());
  const restoringSession = useRef(new Map<string, string>());
  const [hostDialog, setHostDialog] = useState<Host | null | undefined>();
  const [importOpen, setImportOpen] = useState<"openSsh" | "external">();
  const [newGroup, setNewGroup] = useState<string>();
  const [folderDialog, setFolderDialog] = useState<{ rename?: string; parent?: string }>();
  const [folderRemoval, setFolderRemoval] = useState<{ group: string; mode: "move" | "delete" }>();
  const [folderRemovalPending, setFolderRemovalPending] = useState(false);
  const [folderRemovalError, setFolderRemovalError] = useState("");
  const removingGroups = folderRemoval ? new Set([folderRemoval.group, ...assetTree.descendants(folderRemoval.group).map(({ id }) => id)]) : undefined;
  const folderMemberCount = removingGroups ? hosts.filter((host) => removingGroups.has(host.group)).length : 0;
  const [folderError, setFolderError] = useState("");
  const [inspector, setInspector] = useState<"containers" | "commands" | "scripts">("containers");
  const [leftPane, setLeftPane] = useState<"assets" | "commands">("assets");
  const [commandRailMenu, setCommandRailMenu] = useState<{ x: number; y: number }>();
  const [createCommandItem, setCreateCommandItem] = useState<ShortcutCreation>();
  const clearCommandRequest = useCallback(() => setCreateCommandItem(undefined), []);
  const [terminalScript, setTerminalScript] = useState<{
    command: NonNullable<ReturnType<typeof findRunnableShortcut>>; pane: string;
  }>();
  const openScript = useCallback((id: string, pane: string) => {
    const command = findRunnableShortcut(id);
    if (command) setTerminalScript({ command, pane });
  }, []);
  const tab = tabs.find((entry) => entry.id === active);
  const localSession = page !== "docker" && Boolean(tab?.panes.some((pane) => pane.local));
  const dock = localSession ? localDock : remoteDock;
  const setDock = localSession ? setLocalDock : setRemoteDock;
  useLayoutEffect(() => {
    if (localSession) setLocalDock("collapsed");
    else setRemoteDock((current) => current === "full" ? "split" : current);
  }, [tab?.id, localSession]);
  const assetPage = page === "assets";
  const activeView = dock === "full" ? undefined : assetPage ? "assets" : page;
  const workspaceView = dock === "full" ? "files" : page === "docker" ? "docker" : leftPane === "commands" ? "commands" : assetPage ? "assets" : "terminal";
  const home = assetPage && dock !== "full";
  const [preferences, setPreferences] = useState(readPreferences);
  const [osTheme, setOsTheme] = useState<"light" | "dark">(() => matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  const appTheme = preferences.appTheme === "system" ? osTheme : preferences.appTheme;
  const dark = appTheme === "dark";
  const terminalPalette = activeTerminalPalette(preferences, dark);
  const terminalPreferences = useMemo(() => ({ ...preferences, terminalPalette }), [preferences, terminalPalette]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteCommand, setPaletteCommand] = useState<{ command: Command; session: string | null }>();
  const [settingsOpen, setSettingsOpen] = useState<false | "theme" | "sync" | "about">(false);
  const [logs, setLogs] = useState<LogTarget>();
  const [output, setOutput] = useState<{ title: string; content: string }>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [removal, setRemoval] = useState<Host>();
  const [removingHost, setRemovingHost] = useState(false);
  const [removalError, setRemovalError] = useState("");
  const [moveDialog, setMoveDialog] = useState<{ host: Host; group: string }>();
  const [shortcutEditors, setShortcutEditors] = useState(0);
  const editingShortcutConfig = useCallback((editing: boolean) => {
    setShortcutEditors((count) => count + (editing ? 1 : -1));
  }, []);
  const editingConfig = shortcutEditors > 0 || hostDialog !== undefined
    || Boolean(folderDialog || folderRemoval || removal || moveDialog || importOpen);
  useLayoutEffect(() => {
    if (!desktopWindow) return;
    void request("config_editing", { editing: editingConfig }).catch(() => undefined);
  }, [editingConfig]);
  const automaticSync = useAutomaticSync(desktopWindow?.label === "main", preferences.networkProxy, editingConfig);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const broadcastPanes = (broadcastOpen || broadcastIds.length > 0) ? tabs.flatMap((entry, tabIndex) => !entry.host || entry.container ? [] :
    orderedPanes(entry).map((pane, index): BroadcastTarget => ({
      id: pane.id,
      name: (tabIndex + 1) + ". " + entry.name + (entry.panes.length > 1 ? " · 分屏 " + (index + 1) : ""),
      path: paths[pane.id],
      online: online[pane.id] === true && !pane.waitingForSource,
      current: pane.id === tab?.focusedPaneId,
    }))) : [];
  const availableBroadcastIds = useMemo(() => broadcastIds.filter((paneId) =>
    tabs.some((entry) => entry.panes.some((pane) => pane.id === paneId))), [broadcastIds, tabs]);
  const broadcastMembers = useMemo(() => availableBroadcastIds.filter((paneId) => online[paneId]), [availableBroadcastIds, online]);
  const broadcasting = broadcastMembers.length >= 2;
  const broadcastConfigured = availableBroadcastIds.length >= 2;
  useLayoutEffect(() => {
    broadcastRoutes.current = broadcasting && !broadcastOpen && page === "terminal" && dock !== "full" ? broadcastMembers : [];
    if (broadcastIds.length !== availableBroadcastIds.length) {
      setBroadcastIds(availableBroadcastIds.length >= 2 ? availableBroadcastIds : []);
    }
  }, [broadcastIds, availableBroadcastIds, broadcastMembers, broadcasting, broadcastOpen, page, dock]);
  const tabGroup = hosts.find((host) => host.id === tab?.host?.id)?.group;
  const session = tab?.host && online[tab.focusedPaneId] ? tab.focusedPaneId : null;
  const terminalMonitorSession = session ?? (tab?.host ? tab.panes.find((pane) => online[pane.id])?.id : undefined);
  const scriptSession = useRef(session);
  scriptSession.current = session;
  useEffect(() => {
    if (!session || tab?.container) return;
    const clean = () => { void request("cleanup_shortcut_scripts", { id: session }).catch(() => undefined); };
    const first = window.setTimeout(clean, 500);
    const timer = window.setInterval(clean, 6 * 60 * 60 * 1000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [session, tab?.container]);
  const dockerHosts = tabs.filter((entry) => entry.host && !entry.container && entry.panes.some((pane) => online[pane.id]));
  const dockerHost = dockerHosts.find((entry) => entry.id === active)
    ?? dockerHosts.find((entry) => entry.host?.id === tab?.host?.id) ?? dockerHosts[0];
  const dockerSession = dockerHost?.panes.find((pane) => pane.id === dockerHost.focusedPaneId && online[pane.id])?.id
    ?? dockerHost?.panes.find((pane) => online[pane.id])?.id ?? null;
  const monitorSession = page === "docker" ? dockerSession : terminalMonitorSession ?? null;
  const fileSession = page === "docker" ? dockerSession : session;
  const fileTab = page === "docker" ? dockerHost : tab;
  const monitorSummaryVisible = !home && Boolean(monitorSession) && page === "terminal"
    && dock !== "full" && layout.showMonitorSummary && !layout.showMetrics;
  const monitorControl = <span className="monitor-control">
    <IconButton label={layout.showMetrics ? "收起主机监控" : "主机监控摘要"} disabled={!monitorSession}
      active={Boolean(monitorSession) && (layout.showMetrics || monitorSummaryVisible)}
      onClick={() => setLayout((current) => current.showMetrics
        ? { ...current, showMetrics: false }
        : { ...current, showMonitorSummary: !current.showMonitorSummary })}><Activity size={16} /></IconButton>
  </span>;
  const selectedSessionTab = page === "docker" ? dockerHost?.id : home ? undefined : active;
  const displayNames = useMemo(() => tabDisplayNames(tabs), [tabs]);
  const sshStatus = prompt?.kind === "trust" ? "SSH 主机确认"
    : prompt?.kind === "credential" ? "SSH 凭据"
    : tab?.host && online[tab.focusedPaneId] ? "SSH 已连接" : "";
  const windowTitle = tab ? (displayNames.get(tab.id) ?? tab.name) + (sshStatus ? " · " + sshStatus : "") + " — Kavro" : "Kavro";
  useEffect(() => {
    if (desktopWindow) void desktopWindow.setTitle(windowTitle).catch(() => undefined);
  }, [windowTitle]);
  const connectedCounts = new Map<string, number>();
  for (const entry of tabs) {
    if (entry.host && !entry.container && entry.panes.some((pane) => online[pane.id])) {
      connectedCounts.set(entry.host.id, (connectedCounts.get(entry.host.id) ?? 0) + 1);
    }
  }
  const connected = new Set(connectedCounts.keys());

  useEffect(() => {
    function sync(event: StorageEvent) {
      const hostChanged = !event.key || event.key === "kavro-hosts" || event.key.startsWith(hostPrefix);
      if (hostChanged) setHosts(readHosts());
      if (hostChanged || event.key?.startsWith(groupPrefix)) setFolders(readGroups());
    }
    function restore() {
      setHosts(readHosts());
      setFolders(readGroups());
      setPreferences(readPreferences());
      setLayout(readLayout());
    }
    function syncPreferences(event: StorageEvent) {
      if (event.key === preferenceKey) setPreferences(readPreferences());
    }
    let listening = true;
    const removeListener = hasDesktop ? listen<string[]>("kavro-hosts-removed", ({ payload }) => {
      if (!listening) return;
      for (const profile of payload) localStorage.setItem(hostPrefix + profile, "null");
      setHosts(readHosts());
    }) : undefined;
    window.addEventListener("storage", sync);
    window.addEventListener("storage", syncPreferences);
    window.addEventListener("kavro-config-restored", restore);
    return () => {
      listening = false;
      void removeListener?.then((unlisten) => unlisten(), () => undefined);
      window.removeEventListener("storage", sync);
      window.removeEventListener("storage", syncPreferences);
      window.removeEventListener("kavro-config-restored", restore);
    };
  }, []);
  useEffect(() => {
    if ((desktopWindow && desktopWindow.label !== "main") || hostDialog !== undefined || settingsOpen || folderRemovalPending) return;
    function renewExpiredAssets() {
      const today = localCalendarDate();
      const changes: Record<string, Host> = {};
      for (const host of readHosts()) {
        if (!host.expiresAt || !host.expiryRenewal) continue;
        const expiresAt = rollExpiry(host.expiresAt, host.expiryRenewal, today);
        if (expiresAt !== host.expiresAt) changes[hostPrefix + host.id] = { ...host, expiresAt };
      }
      if (Object.keys(changes).length) {
        updateConfig(changes);
        setHosts(readHosts());
      }
    }
    renewExpiredAssets();
    const timer = window.setInterval(renewExpiredAssets, 60_000);
    window.addEventListener("focus", renewExpiredAssets);
    window.addEventListener("kavro-config-restored", renewExpiredAssets);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", renewExpiredAssets);
      window.removeEventListener("kavro-config-restored", renewExpiredAssets);
    };
  }, [hostDialog, settingsOpen, folderRemovalPending]);
  const onPath = useCallback((key: string, path: string) => setPaths((current) => current[key] === path ? current : { ...current, [key]: path }), []);
  const onStatus = useCallback((key: string, value: boolean) => {
    setOnline((current) => ({ ...current, [key]: value }));
    for (const [tab, source] of restoringSession.current) {
      if (source === key) restoringSession.current.delete(tab);
    }
    if (value) setTabs((current) => current.map((entry) => entry.panes.some((pane) => pane.waitingForSource && pane.source === key)
      ? { ...entry, panes: entry.panes.map((pane) => pane.source === key && pane.waitingForSource ? { ...pane, waitingForSource: false } : pane) }
      : entry));
  }, []);
  const onFocus = useCallback((paneId: string) => {
    setTabs((current) => current.map((entry) => entry.focusedPaneId !== paneId && entry.panes.some((pane) => pane.id === paneId)
      ? { ...entry, focusedPaneId: paneId } : entry));
  }, []);
  const notify = useCallback((text: string) => {
    clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => setNotice(""), 6500);
  }, []);
  useEffect(() => {
    function configError(event: Event) { notify(message((event as CustomEvent).detail)); }
    window.addEventListener("kavro-config-error", configError);
    return () => { clearTimeout(noticeTimer.current); window.removeEventListener("kavro-config-error", configError); };
  }, [notify]);
  const windowSizing = useWindowSizing(desktopWindow, preferences, () => {
    updatePreferences({ ...readPreferences(), windowMode: "remember" });
  }, notify);
  const updates = useUpdates(desktopWindow?.label === "main", preferences.updatePolicy, preferences.networkProxy);
  const prompts = useRef<Prompt[]>([]);
  const enqueue = useCallback((item: Prompt) => {
    prompts.current.push(item);
    if (prompts.current.length === 1) setPrompt(item);
  }, []);
  const trust = useCallback((host: Host, fingerprint: string, paneId: string, changed?: boolean) => new Promise<boolean>((finish) => {
    enqueue({ kind: "trust", host, fingerprint, paneId, changed, finish });
  }), [enqueue]);
  const askCredential = useCallback((host: Host, reason: string | null, paneId: string) => new Promise<Auth | undefined>((finish) => {
    enqueue({ kind: "credential", host, reason, paneId, finish });
  }), [enqueue]);

  const saveTrust = useCallback((before: Host, fingerprint?: string, paneId?: string) => {
    if (!fingerprint || before.fingerprint === fingerprint) return;
    const current = readHosts().find((host) => host.id === before.id);
    if (current && sameSshHost(current, before)) {
      writeHost(current.id, { ...current, fingerprint });
      setHosts(readHosts());
    }
    if (!paneId) return;
    setTabs((tabs) => tabs.map((tab) => {
      const host = tab.host;
      return tab.panes.some((pane) => pane.id === paneId) && sameSshHost(host, before) && host
        ? { ...tab, host: { ...host, fingerprint } } : tab;
    }));
  }, []);

  async function testConnection(host: Connection) {
    const candidate = { ...host, settings: preferences.ssh, remember: false };
    const testId = id();
    let result = await request<OpenResult>("test_ssh", { host: candidate });
    if (result.type === "unverified") {
      if (!await trust(host, result.fingerprint, testId, result.changed)) throw new Error("已取消测试");
      if (result.changed) candidate.previousFingerprint = candidate.fingerprint;
      candidate.fingerprint = result.fingerprint;
      result = await request<OpenResult>("test_ssh", { host: candidate });
    }
    if (result.type === "credential") throw new Error(result.reason ?? "请输入凭据后再测试");
    if (result.type !== "connected") throw new Error("连接未通过验证");
    saveTrust(host, candidate.fingerprint);
    return candidate.fingerprint;
  }

  function finishPrompt(value?: boolean | Auth) {
    const current = prompts.current.shift();
    if (!current) return;
    if (current.kind === "trust") {
      current.finish(value === true);
    } else {
      current.finish(typeof value === "object" ? value : undefined);
    }
    setPrompt(prompts.current[0]);
  }
  const abandonPrompts = useCallback((ids: string[], profiles?: ReadonlySet<string>) => {
    prompts.current = prompts.current.filter((item) => {
      if (!ids.includes(item.paneId) && !profiles?.has(item.host.id)) return true;
      if (item.kind === "trust") item.finish(false);
      else item.finish();
      return false;
    });
    setPrompt(prompts.current[0]);
  }, []);
  useLayoutEffect(() => {
    const knownHosts = new Set(hosts.map((host) => host.id));
    const removedTabs = tabs.filter((entry) => entry.host && !knownHosts.has(entry.host.id));
    if (!removedTabs.length) return;
    const removedTabIds = new Set(removedTabs.map((entry) => entry.id));
    const removedPanes = removedTabs.flatMap((entry) => entry.panes.map((pane) => pane.id));
    const removedHosts = new Set(removedTabs.flatMap((entry) => entry.host ? [entry.host.id] : []));
    for (const entry of removedTabs) {
      reconnectAttempts.current.delete(entry.id);
      restoringSession.current.delete(entry.id);
    }
    abandonPrompts(removedPanes, removedHosts);
    setLogs((current) => current && removedPanes.includes(current.session) ? undefined : current);
    const remaining = tabs.filter((entry) => !removedTabIds.has(entry.id));
    setTabs(remaining);
    setActive((current) => removedTabIds.has(current) ? remaining[0]?.id ?? "" : current);
    if (!remaining.length) {
      setPage("assets");
      setLeftPane("assets");
      setLocalDock("collapsed");
      setRemoteDock("collapsed");
      if (initialProfile && desktopWindow?.label !== "main") void desktopWindow?.close().catch((error) => notify(message(error)));
    }
  }, [hosts, tabs, abandonPrompts, notify]);
  const [terminatedPanes, setTerminatedPanes] = useState<string[]>([]);
  const closeTerminatedPane = useCallback((paneId: string) => {
    setTerminatedPanes((current) => [...current, paneId]);
  }, []);
  useLayoutEffect(() => {
    if (!terminatedPanes.length) return;
    const ids = new Set(terminatedPanes);
    setTerminatedPanes([]);
    abandonPrompts(terminatedPanes);
    setLogs((current) => current && ids.has(current.session) ? undefined : current);
    let changed = false;
    const remaining = tabs.flatMap((entry) => {
      const removed = entry.panes.filter((pane) => ids.has(pane.id));
      if (!removed.length) return [entry];
      changed = true;
      let panes = entry.panes.filter((pane) => !ids.has(pane.id));
      if (!panes.length) {
        restoringSession.current.delete(entry.id);
        reconnectAttempts.current.delete(entry.id);
        return [];
      }
      const detached = panes.filter((pane) => pane.waitingForSource && pane.source && ids.has(pane.source));
      if (detached.length) {
        const existing = panes.find((pane) => !pane.waitingForSource);
        const source = existing ?? detached[0];
        if (!existing) restoringSession.current.set(entry.id, source.id);
        panes = panes.map((pane) => !detached.includes(pane) ? pane : pane.id === source.id
          ? { id: pane.id, host: entry.host } : { ...pane, source: source.id, waitingForSource: !existing });
      } else if (ids.has(restoringSession.current.get(entry.id) ?? "")) restoringSession.current.delete(entry.id);
      let tree = entry.tree;
      for (const pane of removed) tree = changeSplit(tree, pane.id, undefined) ?? panes[0].id;
      return [{ ...entry, panes, tree, focusedPaneId: ids.has(entry.focusedPaneId) ? panes[0].id : entry.focusedPaneId }];
    });
    if (!changed) return;
    setTabs(remaining);
    setActive((current) => remaining.some((tab) => tab.id === current) ? current : remaining.at(-1)?.id ?? "");
    if (!remaining.length) {
      setPage("assets");
      setLocalDock("collapsed");
      setRemoteDock("collapsed");
      if (initialProfile && desktopWindow?.label !== "main") void desktopWindow?.close().catch((error) => notify(message(error)));
    }
  }, [terminatedPanes, tabs, abandonPrompts, notify]);
  function saveHost(host: Host) {
    const createdAt = host.createdAt ?? (hosts.some((entry) => entry.id === host.id) ? undefined : new Date().toISOString());
    writeHost(host.id, { ...host, createdAt });
    setHosts(readHosts());
    setFolders(readGroups());
    setHostDialog(undefined);
  }
  async function forgetHost(host: Host) {
    try {
      await request("forget_ssh_credential", { profile: host.id });
      notify("已清除「" + host.name + "」的系统凭据");
    } catch (error) {
      notify(message(error));
    }
  }
  async function removeHost(host: Host) {
    if (removingHost) return;
    setRemovingHost(true);
    setRemovalError("");
    try {
      await commitConfig({ [hostPrefix + host.id]: null }, []);
      setHosts(readHosts());
      setRemoval(undefined);
    } catch (error) {
      setRemovalError(message(error));
      return;
    } finally {
      setRemovingHost(false);
    }
    try {
      if (hasDesktop) await request("forget_ssh_credential", { profile: host.id });
      notify("已移除「" + host.name + "」");
    } catch (error) {
      notify("主机已移除，凭据清理失败 · " + message(error));
    }
  }
  function activate(tab: WorkspaceTab) {
    setLeftPane("assets");
    setTabs((current) => [...current, tab]);
    setActive(tab.id);
    setPage("terminal");
  }
  function addHost(group?: string) {
    setNewGroup(group);
    setHostDialog(null);
  }
  function addFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    const tree = folderTree(readGroups());
    const before = folderDialog?.rename ? tree.byId.get(folderDialog.rename) : undefined;
    const parent = before ? tree.parents.get(before.id) : folderDialog?.parent;
    if (parent && !tree.byId.has(parent)) {
      setFolderError("上级文件夹已移除");
      return;
    }
    if (name === rootGroup || tree.children(parent).some((folder) => folder.id !== before?.id && folder.name === name)) {
      setFolderError("当前层级已有同名文件夹");
      return;
    }
    const folder: Folder = { id: before?.id ?? id(), name, parent, order: before?.order };
    updateConfig({ [groupPrefix + folder.id]: folder });
    setFolders(readGroups());
    setFolderDialog(undefined);
  }
  function editFolder(rename?: string, parent?: string) {
    setFolderError("");
    setFolderDialog({ rename, parent });
  }
  const moveFolder: MoveFolder = (source, target, placement) => {
    const changes = folderTree(readGroups()).moveFolder(source, target, placement);
    if (!changes?.length) return;
    updateConfig(Object.fromEntries(changes.map((folder) => [groupPrefix + folder.id, folder])));
    setFolders(readGroups());
  };
  async function removeFolder() {
    if (!folderRemoval || folderRemovalPending) return;
    const { group, mode } = folderRemoval;
    const current = readHosts();
    const branch = new Set([group, ...folderTree(readGroups()).descendants(group).map(({ id }) => id)]);
    const members = current.filter((host) => branch.has(host.group));
    const changes: Record<string, Host | null> = {};
    if (mode === "move" && members.length) {
      const root = current.filter((host) => host.group === rootGroup);
      for (const [order, host] of [...root, ...members].entries()) {
        changes[hostPrefix + host.id] = { ...host, group: rootGroup, order };
      }
    } else {
      for (const host of members) changes[hostPrefix + host.id] = null;
    }
    setFolderRemovalPending(true);
    setFolderRemovalError("");
    try {
      await commitConfig(changes, [...branch].map((folder) => groupPrefix + folder));
      setHosts(readHosts());
      setFolders(readGroups());
      setFolderRemoval(undefined);
    } catch (error) {
      setFolderRemovalError(message(error));
      return;
    } finally {
      setFolderRemovalPending(false);
    }
    if (mode === "delete" && hasDesktop && members.length) {
      const results = await Promise.allSettled(members.map((host) => request("forget_ssh_credential", { profile: host.id })));
      const failed = results.filter((result) => result.status === "rejected").length;
      if (failed) notify("文件夹已删除，" + failed + " 台服务器的系统凭据清理失败");
    }
  }
  function moveHost(profile: string, group: string, target?: { id: string; side: InsertSide }) {
    const current = readHosts();
    const host = current.find((entry) => entry.id === profile);
    if (!host || target?.id === profile || (!target && host.group === group)
      || (group !== rootGroup && !readGroups().some((folder) => folder.id === group))) return;
    const siblings = current.filter((item) => item.group === group && item.id !== profile);
    const index = target ? siblings.findIndex((item) => item.id === target.id) : siblings.length;
    if (index < 0) return;
    siblings.splice(index + Number(target?.side === "after"), 0, { ...host, group });
    updateConfig(Object.fromEntries(siblings.map((item, order) => [hostPrefix + item.id, { ...item, order }])));
    setFolders(readGroups());
    setHosts(readHosts());
  }
  function openWindow(host: Host) {
    void request("open_host_window", { profile: host.id }).catch((error) => notify(message(error)));
  }
  useEffect(() => {
    function selectPane(event: Event) {
      const key = (event as CustomEvent<string>).detail;
      const entry = tabs.find(t => t.panes.some(p => p.id === key));
      if (entry) { pickTab(entry.id); onFocus(key); }
    }
    function directory(event: Event) {
      const { pane } = (event as CustomEvent).detail;
      if (pane === fileSession) setFileDock("split");
    }
    window.addEventListener("kavro-focus-pane", selectPane);
    window.addEventListener("kavro-directory", directory);
    return () => {
      window.removeEventListener("kavro-focus-pane", selectPane);
      window.removeEventListener("kavro-directory", directory);
    };
  }, [tabs, fileSession, onFocus]);
  function pickTab(key: string, keepLibrary = false) {
    if (!keepLibrary) setLeftPane("assets");
    setActive(key);
    setPage("terminal");
    setDock((current) => current === "full" ? "split" : current);
  }
  function reconnect(entry: WorkspaceTab, host = hosts.find((item) => item.id === entry.host?.id) ?? entry.host,
    paneId = entry.focusedPaneId, automatic = false) {
    if (!host || entry.container) return;
    const restoring = restoringSession.current.get(entry.id);
    if (restoring && (automatic || (restoring !== paneId && entry.panes.some(p => p.id === restoring && online[p.id] !== false)))) return;
    const sameEndpoint = sameSshHost(entry.host, host);
    const source = sameEndpoint ? entry.panes.find((pane) => online[pane.id] && pane.id !== paneId) : undefined;
    const targeted = entry.panes.find((pane) => pane.id === paneId);
    if (!targeted) return;
    const reopening = source ? [targeted] : entry.panes;
    const replacements = new Map(reopening.map((pane) => [pane.id, id()]));
    setBroadcastIds((current) => {
      if (!current.some((key) => replacements.has(key))) return current;
      const next = sameEndpoint
        ? current.map((key) => replacements.get(key) ?? key)
        : current.filter((key) => !replacements.has(key));
      return next.length >= 2 ? next : [];
    });
    const fresh = replacements.get(paneId)!;
    if (!source) restoringSession.current.set(entry.id, fresh);
    abandonPrompts(reopening.map((pane) => pane.id));
    const panes = entry.panes.map((pane): Pane => {
      const next = replacements.get(pane.id);
      if (!next) return pane;
      // Open through the credential-aware entry point even if a sibling is online.
      if (pane.id === paneId) return { id: next, host, freshTransport: true, zoomSize: pane.zoomSize };
      return { id: next, source: fresh, waitingForSource: true };
    });
    if (automatic) reconnectAttempts.current.set(entry.id, (reconnectAttempts.current.get(entry.id) ?? 0) + 1);
    else reconnectAttempts.current.delete(entry.id);
    setTabs((current) => current.map((item) => item.id !== entry.id ? item : {
      ...item, host, name: item.customName ? item.name : host.name, panes,
      tree: remapSplit(item.tree, replacements),
      focusedPaneId: replacements.get(item.focusedPaneId) ?? item.focusedPaneId,
    }));
    if (!automatic) pickTab(entry.id);
  }

  function pickHost(host: Host) {
    activate(sshTab(host));
    setDock((current) => current === "full" ? "split" : current);
  }
  function closeTab(key: string) {
    const index = tabs.findIndex((value) => value.id === key);
    const remaining = tabs.filter((value) => value.id !== key);
    reconnectAttempts.current.delete(key);
    restoringSession.current.delete(key);
    abandonPrompts(tabs[index]?.panes.map((pane) => pane.id) ?? []);
    setTabs(remaining);
    if (active === key) setActive(remaining[Math.max(0, index - 1)]?.id ?? "");
  }
  function filterTabs(mode: "others" | "all" | "left" | "right", anchor = active) {
    const index = tabs.findIndex((entry) => entry.id === anchor);
    if (index === -1) return;
    const keep = tabs.filter((item, position) => item.pinned || (mode === "others" ? position === index
      : mode === "left" ? position >= index : mode === "right" && position <= index));
    const keys = new Set(keep.map((entry) => entry.id));
    for (const entry of tabs) if (!keys.has(entry.id)) {
      reconnectAttempts.current.delete(entry.id);
      restoringSession.current.delete(entry.id);
    }
    abandonPrompts(tabs.filter((entry) => !keys.has(entry.id)).flatMap((entry) => entry.panes.map((pane) => pane.id)));
    setTabs(keep);
    if (!keys.has(active)) setActive(keep.find((item) => item.id === anchor)?.id ?? keep[0]?.id ?? "");
  }
  function moveTab(offset: number) {
    setTabs((current) => {
      const index = current.findIndex((entry) => entry.id === active);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= current.length || !!current[index].pinned !== !!current[target].pinned) return current;
      const next = [...current];
      const [entry] = next.splice(index, 1);
      next.splice(target, 0, entry);
      return next;
    });
  }
  function focusSplit(direction: Direction, offset: number) {
    if (!tab) return;
    const { panes } = splitLayout(tab.tree);
    const horizontal = direction === "row";
    const origin = panes[tab.focusedPaneId];
    const center = (bounds: typeof origin) => horizontal ? bounds.left + bounds.width / 2 : bounds.top + bounds.height / 2;
    const cross = (bounds: typeof origin) => horizontal ? bounds.top + bounds.height / 2 : bounds.left + bounds.width / 2;
    const next = Object.entries(panes).filter(([, bounds]) => (center(bounds) - center(origin)) * offset > 0)
      .sort(([, first], [, second]) => {
        const distance = (bounds: typeof origin) => Math.hypot(center(bounds) - center(origin), 2 * (cross(bounds) - cross(origin)));
        return distance(first) - distance(second);
      })[0]?.[0];
    if (next) setTool({ pane: next, action: "focus", sequence: id() });
  }
  function split(direction: Direction, entry = tab) {
    if (!entry) return;
    const source = entry.panes.find((pane) => pane.id === entry.focusedPaneId && online[pane.id])?.id
      ?? entry.panes.find((pane) => online[pane.id])?.id;
    if (entry.host && !source) return;
    const pane: Pane = entry.host ? { id: id(), source, container: entry.container ? entry.panes[0]?.container : undefined }
      : { id: id(), local: true };
    const fork = { id: id(), direction, ratio: 50, first: entry.focusedPaneId, second: pane.id };
    setTabs((current) => current.map((item) => item.id === entry.id ? {
      ...item, panes: [...item.panes, pane], tree: changeSplit(item.tree, fork.first, fork) ?? fork,
      focusedPaneId: pane.id,
    } : item));
  }
  function closePane(key: string) {
    if (tab && tab.panes.length > 1) closeTerminatedPane(key);
  }
  function openContainer(container: string, name: string, source = session, host = tab?.host) {
    if (!source || !host) return;
    const key = id();
    activate({ id: key, name, host, panes: [{ id: key, source, container }], tree: key, focusedPaneId: key, container: true });
  }
  function openLocal() {
    if (hasDesktop) activate(localTab());
  }
  function showAssetPage() {
    setLeftPane("assets");
    setPage("assets");
    if (dock === "full") setDock("collapsed");
  }
  function navigate(destination: "terminal" | "docker" | "database") {
    if (destination === "database") setShowLeftPane(true);
    setLeftPane("assets");
    setPage(destination);
    setDock((current) => current === "full" ? "split" : current);
  }
  function toggleLeftPane() {
    setShowLeftPane((visible) => !visible);
  }
  function toggleFiles() {
    setFlightDrop(true);
    window.setTimeout(() => setFlightDrop(false), 240);
    setDock(dock === "collapsed" ? "split" : "collapsed");
  }
  function setFileDock(mode: DockMode) {
    if (mode === "full") {
      setLeftPane("assets");
      if (page === "assets") setPage("terminal");
    }
    setDock(mode);
  }
  const showOutput = (title: string, content: string) => setOutput({ title, content });
  function showLogs(session: string, object: string, name: string) {
    setLogs({ session, object, name });
  }
  function editTerminalText(text = "", language?: ScriptType) {
    if (!tab || !online[tab.focusedPaneId]) return;
    pickTab(active, true);
    setTool({ pane: tab.focusedPaneId, action: "edit", text, language, sequence: id() });
  }
  function insertCommand(text: string, execute = false) {
    if (!session) return;
    pickTab(active, true);
    setTool({ pane: session, action: "paste", text, execute, sequence: id() });
  }
  async function stageScript(target: string | null, name: string, text: string, interpreter: "sh" | "bash" | "python3") {
    if (!target || tab?.container) throw new Error("请在 SSH 主机终端中运行脚本");
    const checkTarget = () => {
      if (scriptSession.current !== target) throw new Error("当前 SSH 会话已切换，请重新选择运行目标");
    };
    checkTarget();
    const path = await request<string>("stage_shortcut_script", { id: target, name, text });
    checkTarget();
    return interpreter + " " + quoteCommandArgument(path);
  }
  const prepareScript: PrepareScript = (...args) => stageScript(session, ...args);
  function updatePreferences(next: Preferences) {
    updateConfig({ [preferenceKey]: next });
    setPreferences(next);
  }
  const zoomTerminal = useCallback((delta: number | "reset", paneId?: string) => {
    setTabs(current => current.map(item => (paneId ? !item.panes.some(p => p.id === paneId) : item.id !== active) ? item : {
      ...item, panes: item.panes.map(p => p.id !== (paneId ?? item.focusedPaneId) ? p : {
        ...p, zoomSize: delta === "reset" ? undefined : clampSize((p.zoomSize ?? preferences.size) + delta),
      }),
    }));
  }, [active, preferences.size]);
  function toggleCommands() {
    if (workspaceView === "commands" && showLeftPane) setLeftPane("assets");
    else showCommands();
  }
  function showCommands() {
    setPage("terminal");
    setDock((current) => current === "full" ? "split" : current);
    setLeftPane("commands");
    setShowLeftPane(true);
  }
  useEffect(() => {
    const scheme = matchMedia("(prefers-color-scheme: light)");
    const update = () => setOsTheme(scheme.matches ? "light" : "dark");
    scheme.addEventListener("change", update);
    return () => scheme.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.density = preferences.density;
    document.documentElement.dataset.theme = appTheme;
    document.documentElement.dataset.glass = preferences.glassStyle;
    if (customTitleBar || macTitleBar) void desktopWindow?.setTheme(appTheme).catch(() => undefined);
  }, [appTheme, preferences.glassStyle, preferences.density]);
  useEffect(() => {
    const root = document.documentElement;
    if (macTitleBar) root.dataset.windowMaterial = "macos-glass";
    if (customTitleBar) void request<boolean>("window_has_mica").then((supported) => {
      if (supported) root.dataset.windowMaterial = "windows-mica";
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => { root.dataset.windowFocus = document.hasFocus() ? "active" : "inactive"; };
    update();
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);
  useEffect(() => {
    function hotkey(event: KeyboardEvent) {
      if (event.isComposing || document.querySelector("dialog[open]")) return;
      const chord = keyChord(event);
      if (!chord) return;
      const fromTerminal = event.target instanceof Element && Boolean(event.target.closest(".xterm"));
      const bindings = preferences.hotkeys;
      // Preserve the shell's control characters while the terminal has focus.
      const panelShortcut = (shortcut: "assets" | "files" | "monitor" | "palette") => {
        const binding = bindings[shortcut];
        const alternate = terminalShortcut(shortcut, binding);
        if (fromTerminal && alternate) return (shortcut === "palette" && chord === binding)
          || chord === availableTerminalShortcut(shortcut, bindings);
        return chord === binding;
      };
      const zoomModifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (page === "terminal" && tab && dock !== "full" && zoomModifier && !event.altKey
        && (chord.endsWith("+=") || chord.endsWith("+-") || chord.endsWith("+0"))
        && (!event.shiftKey || (isMac && chord.endsWith("+=")))) {
        zoomTerminal(chord.endsWith("+0") ? "reset" : chord.endsWith("+-") ? -1 : 1);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (chord === (isMac ? "Meta+," : "Ctrl+,")) setSettingsOpen("theme");
      else if (chord === preferences.hotkeys.newHost) addHost();
      else if (chord === preferences.hotkeys.commands) toggleCommands();
      else if (chord === preferences.hotkeys.find && home && leftPane === "assets") {
        assetSearch.current?.focus();
      } else if (chord === preferences.hotkeys.find && page === "terminal" && dock !== "full" && tab) {
        setTool({ pane: tab.focusedPaneId, action: "search", sequence: id() });
      } else if (panelShortcut("assets")) toggleLeftPane();
      else if (panelShortcut("files")) toggleFiles();
      else if (panelShortcut("monitor")) toggleMetrics();
      else if (panelShortcut("palette")) setPaletteOpen(true);
      else if (chord === preferences.hotkeys.refresh && dock !== "collapsed") {
        setRefreshFiles((value) => value + 1);
      } else if (chord === preferences.hotkeys.fullscreen && desktopWindow) {
        windowAction(async () => desktopWindow.setFullscreen(!await desktopWindow.isFullscreen()));
      } else if (chord === preferences.hotkeys.home) navigate("terminal");
      else if (chord === preferences.hotkeys.newWindow && tab?.host) openWindow(tab.host);
      else if (chord === preferences.hotkeys.splitRight && session) split("row");
      else if (chord === preferences.hotkeys.splitDown && session) split("column");
      else if (chord === preferences.hotkeys.focusLeft && tab) focusSplit("row", -1);
      else if (chord === preferences.hotkeys.focusRight && tab) focusSplit("row", 1);
      else if (chord === preferences.hotkeys.focusUp && tab) focusSplit("column", -1);
      else if (chord === preferences.hotkeys.focusDown && tab) focusSplit("column", 1);
      else if (chord === preferences.hotkeys.closeTab && tab) closeTab(tab.id);
      else if (chord === preferences.hotkeys.newTab) {
        if (tab?.host && !home) activate(sshTab(tab.host)); else openLocal();
      }
      else if (chord === preferences.hotkeys.moveLeft && tab) moveTab(-1);
      else if (chord === preferences.hotkeys.moveRight && tab) moveTab(1);
      else if (chord === preferences.hotkeys.closeOthers && tab) filterTabs("others");
      else if (chord === preferences.hotkeys.closeAll && tab) filterTabs("all");
      else if (chord === preferences.hotkeys.closeLeft && tab) filterTabs("left");
      else if (chord === preferences.hotkeys.closeRight && tab) filterTabs("right");
      else if ((isMac ? /^Meta\+[1-9]$/ : /^Alt\+[1-9]$/).test(chord) && tabs[Number(chord.slice(-1)) - 1]) {
        pickTab(tabs[Number(chord.slice(-1)) - 1].id);
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", hotkey, true);
    return () => window.removeEventListener("keydown", hotkey, true);
  }, [preferences.hotkeys, tabs, tab, session, page, dock, home, showLeftPane, leftPane, workspaceView, toggleMetrics, zoomTerminal]);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    if (!macTitleBar || !desktopWindow) return;
    const current = desktopWindow;
    const refresh = () => { void current.isFullscreen().then(setFullscreen).catch(() => undefined); };
    refresh();
    const unlisten = current.onResized(refresh).catch(() => undefined);
    return () => { void unlisten.then((remove) => remove?.()); };
  }, []);
  useEffect(() => {
    if (!macTitleBar || !desktopWindow) return;
    const syncMenu = () => {
      const { closeTab, newHost, newTab, fullscreen } = preferences.hotkeys;
      void request("update_mac_shortcuts", { shortcuts: [closeTab, newHost, newTab, fullscreen] })
        .catch((error) => notify(message(error)));
    };
    syncMenu();
    const unlisten = desktopWindow.onFocusChanged(({ payload }) => { if (payload) syncMenu(); }).catch(() => undefined);
    return () => { void unlisten.then((remove) => remove?.()); };
  }, [preferences.hotkeys, notify]);
  useEffect(() => {
    if (!macTitleBar || !desktopWindow) return;
    const current = desktopWindow;
    const unlisten = current.listen<string>("kavro-menu", ({ payload }) => {
      if (document.querySelector("dialog[open]")) return;
      if (payload === "settings") setSettingsOpen("theme");
      if (payload === "close-tab" && tab) closeTab(tab.id);
      if (payload === "new-host") addHost();
      if (payload === "new-tab") {
        if (tab?.host && !home) activate(sshTab(tab.host)); else openLocal();
      }
      if (payload === "fullscreen") {
        windowAction(async () => current.setFullscreen(!await current.isFullscreen()));
      }
    }).catch(() => undefined);
    return () => { void unlisten.then((remove) => remove?.()); };
  }, [tabs, tab, active, home]);
  function windowAction(action: () => Promise<void>) {
    void action().catch((error) => notify(message(error)));
  }

  function deleteFolder(group: string) {
    setFolderRemovalError("");
    setFolderRemoval({ group, mode: "move" });
  }
  function hostActions(host: Host): MenuItem[] {
    return [
      { label: "打开终端", action: () => pickHost(host) },
      { label: "在新标签连接", action: () => activate(sshTab(host)) },
      { label: "在新窗口连接", action: () => openWindow(host) },
      { label: "测量延迟", action: () => { void assetLatency.measure([host]).then((result) => {
        if (result) notify(host.name + " · " + (result.status === "measured" ? result.milliseconds + " ms" : result.status === "timedOut" ? "超时" : "不可达"));
      }); } },
      { label: "复制连接地址", action: () => {
        const address = host.hostname.includes(":") && !host.hostname.startsWith("[") ? "[" + host.hostname + "]" : host.hostname;
        void writeText(host.username + "@" + address + ":" + host.port).then(() => notify("已复制连接地址")).catch((error) => notify(message(error)));
      } },
      { label: "编辑主机", separated: true, action: () => setHostDialog(host) },
      { label: "移动到文件夹", action: () => setMoveDialog({ host, group: host.group }) },
      { label: "复制主机配置", action: () => saveHost({ ...host, id: id(), name: host.name + " 副本", createdAt: undefined }) },
      { label: "清除已保存凭据", action: () => void forgetHost(host) },
      { label: "移除主机", separated: true, danger: true, action: () => { setRemovalError(""); setRemoval(host); } },
    ];
  }

  const inspectorTabs = <div className="inspector-tabs glass-control" role="group" aria-label="右侧工具">
    <button type="button" className={inspector === "containers" ? "selected" : ""} aria-pressed={inspector === "containers"}
      onClick={() => setInspector("containers")}><DockerIcon size={14} />容器</button>
    <button type="button" className={inspector === "commands" ? "selected" : ""} aria-pressed={inspector === "commands"}
      onClick={() => setInspector("commands")}><Zap size={14} />收藏指令</button>
    <button type="button" className={inspector === "scripts" ? "selected" : ""}
      aria-label="收藏脚本" title="收藏脚本" aria-pressed={inspector === "scripts"}
      onClick={() => setInspector("scripts")}><ScriptIcon />脚本</button>
  </div>;

  const tabList = useRef<HTMLDivElement>(null);
  const [terminalSpace, setTerminalSpace] = useState<HTMLDivElement | null>(null);
  const [headerTransfers, setHeaderTransfers] = useState<HTMLDivElement | null>(null);
  const hasSessionTabs = tabs.length > 0;
  useEffect(() => {
    const list = tabList.current;
    if (!list) return;
    function scrollTabs(event: WheelEvent) {
      if (!list || list.scrollWidth <= list.clientWidth || !event.deltaY || event.deltaX || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? list.clientWidth : 1;
      list.scrollBy({ left: event.deltaY * units, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    }
    list.addEventListener("wheel", scrollTabs, { passive: false });
    return () => list.removeEventListener("wheel", scrollTabs);
  }, [hasSessionTabs]);
  useLayoutEffect(() => {
    const list = tabList.current;
    if (!list) return;
    const selected = list.querySelector<HTMLElement>(".tab.active");
    list.toggleAttribute("data-active-tab", Boolean(selected));
    if (!selected) return;
    function updateIndicator() {
      if (!list || !selected) return;
      list.style.setProperty("--active-tab-x", selected.offsetLeft + "px");
      list.style.setProperty("--active-tab-width", selected.offsetWidth + "px");
      const left = selected.offsetLeft;
      const right = left + selected.offsetWidth;
      if (left < list.scrollLeft) list.scrollTo({ left, behavior: "instant" });
      else if (right > list.scrollLeft + list.clientWidth) list.scrollTo({ left: right - list.clientWidth, behavior: "instant" });
    }
    updateIndicator();
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(list);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [selectedSessionTab, tabs, transferring]);

  const sessionTabs = hasSessionTabs && (
    <div className="title-tabs">
      <div ref={tabList} role="tablist" aria-label="工作区标签" className="tab-list" onKeyDown={(event) => {
        if (!(event.target instanceof HTMLButtonElement) || event.target.getAttribute("role") !== "tab"
          || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (!keys.includes(event.key)) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
        const current = buttons.indexOf(event.target);
        const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (current + (event.key === "ArrowLeft" ? buttons.length - 1 : 1)) % buttons.length;
        event.preventDefault();
        buttons[index]?.click();
        buttons[index]?.focus();
      }}>
        {tabs.map((entry) => {
            const displayName = displayNames.get(entry.id) ?? entry.name;
            const tabCwd = paths[entry.focusedPaneId];
            const tabTitle = tabCwd ? `${displayName} · ${tabCwd}` : displayName;
            return <div className={entry.id === selectedSessionTab ? "tab active" : "tab"} key={entry.id}
              {...folderDrop("application/x-kavro-tab", (source) => {
                if (source === entry.id) return;
                setTabs((current) => {
                  const index = current.findIndex((tab) => tab.id === source);
                  const target = current.findIndex((tab) => tab.id === entry.id);
                  if (index < 0 || target < 0 || !!current[index].pinned !== !!current[target].pinned) return current;
                  const next = [...current];
                  const [moved] = next.splice(index, 1);
                  next.splice(target, 0, moved);
                  return next;
                });
              })}
              onContextMenu={(event) => { event.preventDefault(); setTabContext({ id: entry.id, x: event.clientX, y: event.clientY }); }}
              onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeTab(entry.id); } }}>
              <button role="tab" {...moveByPointer("application/x-kavro-tab", entry.id)} onKeyDown={(event) => {
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  const bounds = event.currentTarget.getBoundingClientRect();
                  setTabContext({ id: entry.id, x: bounds.left, y: bounds.bottom });
                }
              }} aria-selected={entry.id === selectedSessionTab} title={tabTitle} onClick={() => pickTab(entry.id)}
                onDoubleClick={() => setRenameTab(entry)}>{entry.container ? <DockerIcon size={15} /> : entry.host ? <Server size={15} /> : <SquareTerminal size={15} />}
                {entry.pinned && <Pin size={13} aria-label="已固定" />}<span>{displayName}</span>{entry.host && transferring.has(entry.host.id) && <Files size={12} className="transfer-active" role="img" aria-label="传输中" />}
                <i className={entry.panes.some((pane) => online[pane.id]) ? "status-dot connected" : "status-dot"} role="img"
                  aria-label={entry.panes.some((pane) => online[pane.id]) ? "已连接" : "未连接"} /></button>
              <IconButton label={`关闭 ${displayName}`} onClick={() => closeTab(entry.id)}><X size={13} /></IconButton>
              <ActionMenu label={displayName + " 标签操作"} contextOnly context={tabContext?.id === entry.id ? tabContext : undefined}
                items={[
                  { label: entry.host ? "新建同主机会话" : "新建本地终端", action: () => entry.host ? activate(sshTab(entry.host)) : openLocal() },
                  { label: entry.pinned ? "取消固定" : "固定标签", action: () => setTabs(current => current
                    .map(item => item.id === entry.id ? { ...item, pinned: !item.pinned } : item)
                    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))) },
                  { label: "重命名会话", action: () => setRenameTab(entry) },
                  { label: "左右分屏", disabled: !entry.panes.some((pane) => online[pane.id]), action: () => { pickTab(entry.id); split("row", entry); } },
                  { label: "上下分屏", disabled: !entry.panes.some((pane) => online[pane.id]), action: () => { pickTab(entry.id); split("column", entry); } },
                  { label: "关闭其他标签", action: () => filterTabs("others", entry.id) },
                  { label: "关闭左侧标签", action: () => filterTabs("left", entry.id) },
                  { label: "关闭右侧标签", action: () => filterTabs("right", entry.id) },
                  { label: "关闭全部标签", action: () => filterTabs("all", entry.id) },
                ]} />
            </div>;
        })}
      </div>
      {tabs.length > 1 && <ActionMenu label="查看全部会话" triggerIcon={<ChevronDown size={14} />}
        items={tabs.map((entry) => ({ id: entry.id, label: displayNames.get(entry.id) ?? entry.name, selected: entry.id === selectedSessionTab,
          action: () => pickTab(entry.id) }))} />}
    </div>
  );

  return <div className="app" onDragOver={(event) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }} onDrop={(event) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }} onContextMenu={(event) => {
    if (!(event.target instanceof HTMLElement && event.target.closest("input, textarea"))) event.preventDefault();
  }}>
    <header className={customTitleBar ? "app-header custom-title" : macTitleBar ? "app-header mac-title" : "app-header"}
      data-fullscreen={fullscreen}>
      {!systemTitleBar && <div className="brand" data-tauri-drag-region>
        <img className="brand-mark" src="/kavro.png" alt="" draggable={false} data-tauri-drag-region />
        <h1 data-tauri-drag-region>Kavro</h1>
      </div>}
        <IconButton label="切换左侧栏" active={showLeftPane} onClick={toggleLeftPane}><PanelLeft size={16} /></IconButton>
      <nav className="workspace-nav glass-control" aria-label="快捷导航"
        data-view={activeView}>
        <IconButton label="服务器列表" caption="服务器" active={activeView === "assets"}
          onClick={showAssetPage}><Server size={17} /></IconButton>
        <IconButton label="终端工作台" caption="终端" active={activeView === "terminal"}
          onClick={() => navigate("terminal")}><SquareTerminal size={18} /></IconButton>
        <IconButton label="Docker" caption="Docker" active={activeView === "docker"}
          onClick={() => navigate("docker")}><DockerIcon size={19} /></IconButton>
        <IconButton label="数据库工作区" caption="数据库" active={activeView === "database"}
          onClick={() => navigate("database")}><Database size={18} /></IconButton>
      </nav>
      {sessionTabs}
      <div className="title-drag" data-tauri-drag-region />
      <div className="header-transfers" ref={setHeaderTransfers} />
      <div className="panel-toggles" aria-label="工作区面板">
        <IconButton label="命令面板" onClick={() => setPaletteOpen(true)}><CommandIcon size={16} /></IconButton>
        <IconButton label="快捷指令库" active={workspaceView === "commands" && showLeftPane} onClick={toggleCommands} onContextMenu={(event) => {
          event.preventDefault();
          setCommandRailMenu({ x: event.clientX, y: event.clientY });
        }}><Zap size={17} /></IconButton>
        <ActionMenu label="快捷指令库操作" contextOnly context={commandRailMenu} items={[
          { label: "打开右侧收藏", action: () => {
            if (home) navigate("terminal");
            setInspector("commands");
            setLayout((current) => ({ ...current, showMetrics: true }));
          } },
          { label: "新建快捷指令", action: () => { showCommands(); setCreateCommandItem("command"); } },
          { label: "新建脚本", action: () => { showCommands(); setCreateCommandItem("script"); } },
          { label: "新建文件夹", action: () => { showCommands(); setCreateCommandItem("folder"); } },
        ]} />
        <IconButton label="设置" active={Boolean(settingsOpen)}
          onClick={() => setSettingsOpen("theme")}><Settings size={17} /></IconButton>
      </div>
      <div className="app-actions">
        {updates.available && <button type="button" className="pill update-badge" onClick={updates.showAvailable}>{updates.ready ? "重启更新" : "更新"} <span className="mono">v{updates.available.version.replace(/^v/i, "")}</span></button>}
        {customTitleBar && desktopWindow && <div className="window-buttons">
          <IconButton label="最小化" onClick={() => windowAction(() => desktopWindow.minimize())}><Minus size={15} /></IconButton>
          <IconButton label="最大化或还原" onClick={() => windowAction(() => desktopWindow.toggleMaximize())}><Maximize2 size={13} /></IconButton>
          <IconButton label="关闭窗口" onClick={() => windowAction(() => desktopWindow.close())}><X size={17} /></IconButton>
        </div>}
      </div>
    </header>
    <div className="app-body"
      style={{ "--right-width": layout.right + "px" } as CSSProperties}>
      <div className={`desk ${showLeftPane ? "with-assets" : ""}`}
        style={{ "--left-width": layout.left + "px", "--dock-height": layout.dock + "px" } as CSSProperties}>
        {showLeftPane && workspaceView === "commands" && <Suspense fallback={<span role="status">正在加载指令…</span>}><QuickCommands editingConfig={editingShortcutConfig} clickAction={preferences.shortcutClick} connected={Boolean(session)}
          insert={insertCommand} editInTerminal={editTerminalText} prepareScript={prepareScript} scriptConnected={Boolean(session && !tab?.container)} dark={dark}
          folderExpansion={{ expanded: expandedCommandFolders, setExpanded: setExpandedCommandFolders }}
          create={createCommandItem} onCreateHandled={clearCommandRequest} /></Suspense>}
        {showLeftPane && workspaceView !== "commands" && page === "database" && <div className="island db-sidebar" ref={setDatabaseSidebar}/>}
        {showLeftPane && workspaceView !== "commands" && page !== "database" && <Assets hosts={hosts} folders={folders} selected={home ? undefined : fileTab?.host?.id} connectedCounts={connectedCounts} transferring={transferring}
          expandedFolders={expandedAssetFolders} setExpandedFolders={setExpandedAssetFolders} onPick={pickHost}
          onCopyHost={(host) => void writeText(host.hostname).then(() => notify("已复制地址 " + host.hostname)).catch((error) => notify(message(error)))}
          actions={hostActions}
          add={addHost} addFolder={(parent) => editFolder(undefined, parent)} renameFolder={editFolder} deleteFolder={deleteFolder} moveFolder={moveFolder}
          moveHost={moveHost} collapse={() => setShowLeftPane(false)} openSync={() => setSettingsOpen("sync")} />}
        {showLeftPane && <Resizer label={workspaceView === "commands" ? "调节快捷指令宽度" : "调节资产列表宽度"} axis="x" value={layout.left} min={175} max={380} onChange={(left) => setLayout((current) => ({ ...current, left }))} />}
        <main className="workbench">
          <div ref={setTerminalSpace} className={dock === "full" ? "terminal-space terminal-suspended" : "terminal-space"}
            inert={dock === "full"} aria-hidden={dock === "full"}>
            <section className="island terminal-island" aria-label="终端工作区" data-terminal={page === "terminal" && Boolean(tab)}
              style={{
                "--terminal-base": terminalBaseColor(terminalPalette),
                "--terminal-fg": palettes[terminalPalette].terminal.foreground,
                "--terminal-accent": palettes[terminalPalette].terminal.cursor,
                "--terminal-toolbar-fg": terminalPalette === "solarizedLight"
                  ? palettes.solarizedLight.terminal.cursor : palettes[terminalPalette].terminal.foreground,
              } as CSSProperties}>
              <AssetsOverview shown={home} hosts={hosts} folders={folders} connected={connected} connect={pickHost} actions={hostActions}
                latency={assetLatency} searchRef={assetSearch} add={addHost} addFolder={(parent) => editFolder(undefined, parent)} renameFolder={editFolder} deleteFolder={deleteFolder} moveFolder={moveFolder} moveHost={moveHost}
                openSync={() => setSettingsOpen("sync")} openCommands={showCommands} openImport={() => setImportOpen("openSsh")} />
              {page === "terminal" && !tab && <div className="terminal-empty">
                <EmptyCard icon={<SquareTerminal size={20} />} title="没有打开的终端">
                  <button type="button" className="pill primary" onClick={showAssetPage}>服务器列表</button>
                  <button type="button" className="pill" disabled={!hasDesktop} onClick={openLocal}>新建本地终端</button>
                </EmptyCard>
              </div>}
              <div className="terminal-toolbar" hidden={page !== "terminal" || !tab}>
                <div className="breadcrumb">{tabGroup && tabGroup !== rootGroup && <><span title={assetTree.label(tabGroup)}>{assetTree.label(tabGroup)}</span><ChevronRight size={13} /></>}<strong>{tab?.name ?? "终端"}</strong>
                  {session && paths[session] && <><ChevronRight size={13} /><span className="mono">{paths[session]}</span></>}</div>
                <div className="panel-actions">
                  <IconButton label="查找终端内容" disabled={!tab} onClick={() => { if (tab) setTool({ pane: tab.focusedPaneId, action: "search", sequence: id() }); }}><Search size={15} /></IconButton>
                  <IconButton label={broadcasting ? "关闭终端广播（" + broadcastMembers.length + " 个会话）"
                    : broadcastConfigured ? "广播等待会话重连，点击关闭" : "广播到 SSH 终端"} active={broadcasting}
                    onClick={() => {
                      if (broadcastConfigured) {
                        setBroadcastIds([]);
                        if (tab) setTool({ pane: tab.focusedPaneId, action: "focus", sequence: id() });
                      } else setBroadcastOpen(true);
                    }}><Radio size={16} /></IconButton>
                  <IconButton label="清空终端显示" disabled={!tab} onClick={() => { if (tab) setTool({ pane: tab.focusedPaneId, action: "clear", sequence: id() }); }}><ClearDisplayIcon /></IconButton>
                  <IconButton label="编辑器" disabled={!tab || !online[tab.focusedPaneId]}
                    onClick={() => editTerminalText()}><TextEditorIcon /></IconButton>
                  <IconButton label="左右分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("row")}><SplitSquareHorizontal size={16} /></IconButton>
                  <IconButton label="上下分屏" disabled={!tab || Boolean(tab.host && !session)} onClick={() => split("column")}><SplitSquareVertical size={16} /></IconButton>
                  {dock !== "full" && monitorControl}
                </div>
              </div>
              <div className={page === "terminal" ? "terminals" : "terminals terminal-suspended"}
                inert={page !== "terminal"} aria-hidden={page !== "terminal"}>
                {tabs.map((entry) => {
                  const { panes, dividers } = splitLayout(entry.tree);
                  const sortedPanes = orderedPanes(entry, panes);
                  return <div key={entry.id} inert={entry.id !== active} aria-hidden={entry.id !== active}
                    className={entry.id === active ? "pane-set" : "pane-set inactive"}>
                  {sortedPanes.map((pane, index) => <div className={"pane-slot" + (entry.focusedPaneId === pane.id ? " focused" : "")} key={pane.id}
                    style={paneStyle(panes[pane.id])}>
                    {entry.panes.length > 1 && <div className="pane-label"><span>分屏 {index + 1}</span><IconButton label={`关闭分屏 ${index + 1}`} onClick={() => closePane(pane.id)}><X size={13} /></IconButton></div>}
                    {pane.waitingForSource ? <div className="terminal-pane"><p className="terminal-status" role="status">
                      {online[pane.source!] === false ? "主会话断开，等待重连" : "等待主会话连接"}
                    </p></div> : <Suspense fallback={<span role="status" className="muted">正在加载终端…</span>}><TerminalPane pane={pane} visible={page === "terminal" && dock !== "full" && entry.id === active}
                      autoFocus={page === "terminal" && dock !== "full" && entry.id === active && entry.focusedPaneId === pane.id} connectionName={entry.name} preferences={pane.zoomSize ? { ...terminalPreferences, size: pane.zoomSize } : terminalPreferences} dark={dark} zoom={delta => zoomTerminal(delta, pane.id)} onPath={onPath} onStatus={onStatus} onExit={closeTerminatedPane} onFocus={onFocus} trust={trust} saveTrust={saveTrust} askCredential={askCredential} notify={notify}
                      tool={tool?.pane === pane.id ? tool : undefined} onScriptPick={openScript}
                      registerBroadcastReceiver={registerBroadcastReceiver} forwardTerminalInput={forwardTerminalInput}
                      retry={reconnectAttempts.current.get(entry.id) ?? 0}
                      onReconnected={() => reconnectAttempts.current.delete(entry.id)}
                      reconnect={entry.host && !entry.container ? (automatic) => reconnect(entry, undefined, pane.id, automatic) : undefined} /></Suspense>}
                  </div>)}
                  {dividers.map((divider) => <div key={divider.id}
                    className={"pane-divider " + divider.direction}
                    style={{ ...boundsStyle(divider), "--split-ratio": divider.ratio + "%" } as CSSProperties}>
                    <Resizer label="调节分屏比例" axis={divider.direction === "row" ? "x" : "y"} relative
                      min={15} max={85} value={divider.ratio} onChange={(ratio) => setTabs((current) => current.map((item) => item.id === entry.id
                        ? { ...item, tree: resizeSplit(item.tree, divider.id, ratio) } : item))} />
                  </div>)}
                </div>;
                })}
              </div>
              <div hidden={page !== "database"}><Suspense fallback={null}><DatabaseWorkspace sidebar={databaseSidebar} sessions={dockerHosts.map(t=>({id:t.host!.id,name:t.name,session:t.panes.find(p=>online[p.id])!.id}))} /></Suspense></div>
              {page === "docker" && <Suspense fallback={<span role="status">正在加载容器…</span>}><Docker session={dockerSession} host={dockerHost?.host} openContainer={(id, name) => openContainer(id, name, dockerSession, dockerHost?.host)}
                showOutput={showOutput} showLogs={showLogs} notify={notify}
                tools={dockerHost ? <div className="docker-host"><SelectField label="Docker SSH 会话" value={dockerHost.id} variant="connected-host"
                  options={dockerHosts.map(({ id, name }) => ({ value: id, label: name, title: name }))} change={setActive} /></div>
                  : <IconButton label="新建 SSH 连接" onClick={() => addHost()}><Plus size={17} /></IconButton>} /></Suspense>}
            </section>
          </div>
          {dock !== "full" && <Resizer label="调节 Xftp 高度" axis="y" value={layout.dock} min={160} max={600} reverse
            snap={{ below: 60, collapsed: dock === "collapsed", collapse: (previous) => {
              if (previous >= 160) setLayout((current) => ({ ...current, dock: Math.round(previous) }));
              setDock("collapsed");
            } }}
            onChange={(height) => {
              setLayout((current) => ({ ...current, dock: height }));
              setDock("split");
            }} />}
          <div className={`dock-space ${dock}`}><FileDock online={online} mode={dock} setMode={setFileDock} session={fileSession} serverId={fileTab?.host?.id}
            serverName={fileTab?.host?.name ?? fileTab?.name} dark={dark} options={preferences.sftp} refreshFiles={refreshFiles} onTransferActivity={onTransferActivity}
            cwd={fileSession ? paths[fileSession] : undefined} queueTarget={headerTransfers} /></div>
        </main>
      </div>
      {!home && <Suspense fallback={null}><Telemetry session={monitorSession} expanded={layout.showMetrics} compact={monitorSummaryVisible}
        compactTarget={terminalSpace} toggle={toggleMetrics}>
        <Resizer label="调节主机监控宽度" axis="x" value={layout.right} min={220} max={420} reverse onChange={(right) => setLayout((current) => ({ ...current, right }))} />
        <section className="island inspector-tools">
          {inspector === "containers" && <div className="inspector-content">
            <Docker session={fileSession} host={fileTab?.host} compact openContainer={(id, name) => openContainer(id, name, fileSession, fileTab?.host)} showOutput={showOutput} showLogs={showLogs} notify={notify}
              compactHeader={inspectorTabs} />
          </div>}
          {inspector !== "containers" && <QuickCommands editingConfig={editingShortcutConfig} key={inspector} collection={inspector} clickAction={preferences.shortcutClick}
            connected={Boolean(session)} insert={insertCommand} editInTerminal={editTerminalText} prepareScript={prepareScript} scriptConnected={Boolean(session && !tab?.container)} dark={dark} openLibrary={showCommands} header={inspectorTabs} />}
        </section>
      </Telemetry></Suspense>}
    </div>
    <div className="xftp-bar">
      <button type="button" className="status-xftp" aria-pressed={dock !== "collapsed"}
        disabled={!hasDesktop} onClick={toggleFiles}>
        <Files size={13} />文件传输<ChevronUp size={12} />
      </button>
    </div>
    {flightDrop && <span className="flight-drop" aria-hidden="true" />}
    <Suspense fallback={null}>
    {paletteOpen && <CommandPalette hosts={hosts}
      sessions={tabs.map(t => ({ id: t.id, name: displayNames.get(t.id) ?? t.name,
        detail: paths[t.focusedPaneId] || t.host?.hostname || "", select: () => pickTab(t.id) }))}
      actions={[
        { name: "添加 SSH 主机", select: () => addHost() },
        { name: "新建本地终端", select: openLocal },
        { name: "快捷指令库", select: showCommands },
        { name: "导入 SSH 配置", select: () => setImportOpen("openSsh") },
        { name: "保存工作空间", select: () => {
          try {
            const saved = snapshot(tabs);
            if (saved === "[]") return notify("没有可保存的会话");
            localStorage.setItem("kavro.workspace.v1", saved);
            notify("工作空间已保存");
          } catch (error) { notify(message(error)); }
        } },
        { name: "恢复工作空间", select: () => {
          try {
            const restored = rebuild(localStorage.getItem("kavro.workspace.v1") ?? "[]", hosts, id);
            if (!restored.length) return notify("没有可恢复的会话");
            setTabs(current => [...current, ...restored].sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned)));
            pickTab(restored[0].id);
          } catch (error) { notify(message(error)); }
        } },
        { name: "外观设置", select: () => setSettingsOpen("theme") },
        { name: "同步设置", select: () => setSettingsOpen("sync") },
        { name: "关于与更新", select: () => setSettingsOpen("about") },
      ]} dismiss={() => setPaletteOpen(false)} connect={pickHost}
      openCommand={(command) => setPaletteCommand({ command, session })} />}
    {paletteCommand && <ShortcutDialog command={paletteCommand.command}
      connected={Boolean(session && paletteCommand.session === session)}
      scriptConnected={Boolean(session && paletteCommand.session === session && !tab?.container)}
      prepareScript={(...args) => stageScript(paletteCommand.session, ...args)}
      insert={insertCommand} editInTerminal={editTerminalText} dismiss={() => setPaletteCommand(undefined)} />}
    {terminalScript && <ShortcutDialog command={terminalScript.command}
      connected={session === terminalScript.pane} scriptConnected={session === terminalScript.pane && !tab?.container}
      prepareScript={(...args) => stageScript(terminalScript.pane, ...args)}
      editInTerminal={editTerminalText}
      insert={(text, execute) => {
        setTool({ pane: terminalScript.pane, action: "paste", text, execute, sequence: id() });
      }}
      dismiss={(submitted) => {
        setTerminalScript(undefined);
        if (!submitted && scriptSession.current === terminalScript.pane) {
          setTool({ pane: terminalScript.pane, action: "focus", sequence: id() });
        }
      }} />}
    </Suspense>
    {broadcastOpen && <BroadcastDialog panes={broadcastPanes} dismiss={() => setBroadcastOpen(false)} apply={(paneIds) => {
        setBroadcastIds(paneIds);
        setBroadcastOpen(false);
        const paneId = session && paneIds.includes(session) ? session : paneIds[0];
        const entry = tabs.find((item) => item.panes.some((pane) => pane.id === paneId));
        if (entry && entry.id !== active) pickTab(entry.id);
        onFocus(paneId);
        setTool({ pane: paneId, action: "focus", sequence: id() });
      }} />}
    {renameTab && <Modal title="重命名会话" dismiss={() => setRenameTab(undefined)}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
        if (!name) return;
        setTabs((current) => current.map((entry) => entry.id === renameTab.id ? { ...entry, name, customName: true } : entry));
        setRenameTab(undefined);
      }}>
        <div className="dialog-content"><label className="file-name-input">会话名称
          <input name="name" defaultValue={renameTab.name} data-modal-focus required maxLength={80} /></label></div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setRenameTab(undefined)}>取消</button>
          <button type="submit" className="pill primary">保存</button></footer>
      </form>
    </Modal>}

    {hostDialog !== undefined && <HostDialog initial={hostDialog} group={newGroup} folders={folders} ssh={preferences.ssh} dismiss={() => setHostDialog(undefined)}
      save={saveHost} test={testConnection} />}
    {folderDialog && <Modal title={folderDialog.rename ? "重命名文件夹" : folderDialog.parent ? "新建子文件夹" : "新建文件夹"} dismiss={() => setFolderDialog(undefined)}>
      <form className="folder-form" onSubmit={addFolder}>
        <div className="dialog-content"><label className="file-name-input">文件夹名称<input name="name" data-modal-focus defaultValue={folderDialog.rename ? assetTree.byId.get(folderDialog.rename)?.name : undefined} placeholder="输入名称" required maxLength={80} /></label>
          {folderError && <p className="inline-error" role="alert">{folderError}</p>}</div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setFolderDialog(undefined)}>取消</button>
          <button className="pill primary">{folderDialog.rename ? "保存" : "创建"}</button></footer>
      </form>
    </Modal>}
    {folderRemoval && <Modal title="删除文件夹" dismiss={() => { if (!folderRemovalPending) setFolderRemoval(undefined); }}>
      <div className="dialog-content">
        <p>删除「{assetTree.label(folderRemoval.group)}」{(removingGroups?.size ?? 0) > 1 ? "及其所有子文件夹" : ""}？
          {folderMemberCount > 0 && "请选择其中 " + folderMemberCount + " 台服务器的处理方式。"}</p>
        {folderMemberCount > 0 && <fieldset className="auth-options" aria-label="服务器处理方式" disabled={folderRemovalPending}>
          <label><input type="radio" name="folder-removal" checked={folderRemoval.mode === "move"} data-modal-focus
            onChange={() => setFolderRemoval({ ...folderRemoval, mode: "move" })} /><span>移到顶层</span></label>
          <label><input type="radio" name="folder-removal" checked={folderRemoval.mode === "delete"}
            onChange={() => setFolderRemoval({ ...folderRemoval, mode: "delete" })} /><span>一并删除</span></label>
        </fieldset>}
        {folderMemberCount > 0 && folderRemoval.mode === "delete" && <p className="warning-box" role="alert">将删除这些服务器的连接配置和已保存凭据。</p>}
        {folderRemovalError && <p className="inline-error" role="alert">{folderRemovalError}</p>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={folderRemovalPending} onClick={() => setFolderRemoval(undefined)}>取消</button>
        <button type="button" disabled={folderRemovalPending} className={folderMemberCount && folderRemoval.mode === "move" ? "pill primary" : "pill danger"}
          onClick={() => void removeFolder()}>{folderRemovalPending ? "正在删除…" : folderMemberCount && folderRemoval.mode === "move" ? "删除文件夹并移到顶层" : "确认删除"}</button>
      </footer>
    </Modal>}
    <Suspense fallback={null}>
    {settingsOpen && <PreferencesDialog key={settingsOpen} initialPage={settingsOpen} openImport={() => setImportOpen("external")} value={preferences} update={updatePreferences}
      windowSizing={windowSizing} automaticSync={automaticSync} dark={dark} close={() => setSettingsOpen(false)}
      updates={updates} />}
    <UpdateNotice updates={updates} connected={Object.values(online).some(Boolean)} />
    {importOpen && <SshImport external={importOpen === "external"} existing={hosts} ssh={preferences.ssh}
      close={() => setImportOpen(undefined)} save={(rows) => {
        const createdAt = new Date().toISOString();
        updateConfig({
          ...Object.fromEntries(rows.filter((host) => host.group !== rootGroup && !assetTree.byId.has(host.group)
            && !assetTree.children().some((folder) => folder.name === host.group)).map((host) => [groupPrefix + host.group, 1])),
          ...Object.fromEntries(rows.map((host) => [hostPrefix + host.id, { ...host, createdAt,
            group: assetTree.children().find((folder) => folder.name === host.group)?.id ?? host.group }])),
        });
        setHosts(readHosts());
        setFolders(readGroups());
        setImportOpen(undefined);
        notify("已导入 " + rows.length + " 台 SSH 主机");
      }} />}
    {logs && <DockerLogs target={logs} close={() => setLogs(undefined)} />}
    </Suspense>
    {moveDialog && <Modal title="移动主机" dismiss={() => setMoveDialog(undefined)}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const { host, group } = moveDialog;
        if (group !== rootGroup && !assetTree.byId.has(group)) return;
        if (group === host.group) { setMoveDialog(undefined); return; }
        moveHost(host.id, group);
        setMoveDialog(undefined);
        notify("已移动「" + host.name + "」");
      }}>
        <div className="form-grid"><div className="form-wide auth-field"><span>将「{moveDialog.host.name}」移动到</span>
          <SelectField label="目标文件夹" value={moveDialog.group} modalFocus
            options={[{ value: rootGroup, label: "顶层" }, ...assetTree.descendants().map(({ id }) => ({ value: id, label: assetTree.label(id) }))]}
            change={(group) => setMoveDialog({ ...moveDialog, group })} />
        </div></div>
        <footer className="dialog-actions"><button type="button" className="pill" onClick={() => setMoveDialog(undefined)}>取消</button>
          <button type="submit" className="pill primary">移动</button></footer>
      </form>
    </Modal>}
    {removal && <Modal title="移除 SSH 主机" dismiss={() => { if (!removingHost) setRemoval(undefined); }}>
      <div className="dialog-content">
        <p>移除「{removal.name}」的连接配置和已保存的凭据，并关闭该主机的会话？</p>
        {removalError && <p className="inline-error" role="alert">{removalError}</p>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={removingHost} onClick={() => setRemoval(undefined)}>取消</button>
        <button type="button" className="pill danger" disabled={removingHost} onClick={() => void removeHost(removal)}>移除主机</button>
      </footer>
    </Modal>}
    {prompt?.kind === "trust" && <Modal key={prompt.paneId} title={prompt.changed ? "主机密钥已变更" : "确认 SSH 连接"} dismiss={() => finishPrompt(false)}>
      <div className="dialog-content"><div className="verification"><ShieldCheck size={22} /><div>
        <b>{prompt.host.hostname}:{prompt.host.port}</b><p>{prompt.changed ? "SSH 主机密钥与上次连接不同。请确认服务器由你重装或更换密钥后再继续。" : "首次连接，是否信任此主机？"}</p>
      </div></div>
      <details className="trust-details"><summary>核对主机指纹</summary>
        {[...(prompt.changed && prompt.host.fingerprint ? [["上次信任", prompt.host.fingerprint]] : []), ["本次收到", prompt.fingerprint]].map(([label, fingerprint]) =>
          <div className="trust-fingerprint" key={label}>
            <span>{label}</span><code>{fingerprint}</code>
            <button type="button" className="pill" onClick={() => void writeText(fingerprint)
              .then(() => notify("指纹已复制")).catch((error) => notify(message(error)))}>复制</button>
          </div>)}
      </details></div>
      <footer className="dialog-actions"><button className="pill" data-modal-focus onClick={() => finishPrompt(false)}>取消</button><button className="pill primary" onClick={() => finishPrompt(true)}>{prompt.changed ? "更新信任并连接" : "信任并连接"}</button></footer>
    </Modal>}
    {prompt?.kind === "credential" && <CredentialPrompt key={prompt.paneId} prompt={prompt} done={finishPrompt} />}
    {notice && <div className="toast" role="status">{notice}<IconButton label="关闭提示" onClick={() => setNotice("")}><X size={15} /></IconButton></div>}
    {output && <Modal dismissOnBackdrop title={output.title} dismiss={() => setOutput(undefined)}><pre className="command-output">{output.content}</pre></Modal>}
  </div>;
}

const root = createRoot(document.getElementById("root")!);
void initConfig().then(() => root.render(<App />)).catch((error) => {
  root.render(<App />);
  setTimeout(() => window.dispatchEvent(new CustomEvent("kavro-config-error", { detail: message(error) })), 500);
});
