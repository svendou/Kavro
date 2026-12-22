import { useEffect, useRef, useState } from "react";
import type { CSSProperties, Dispatch, FormEvent, SetStateAction } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Copy, Files, FolderPlus, PanelLeft, Plus, Radio, Search, Server, Terminal, Zap } from "lucide-react";
import type { Preferences } from "./preferences";
import {
  assetFolderDragType,
  groupPrefix,
  hostDragType,
  hostPrefix,
  id,
  message,
  request,
  rootGroup,
  type Auth,
  type Connection,
  type Host,
  type Pane,
} from "./data";
import {
  ActionMenu,
  EmptyCard,
  folderDrop,
  FolderIcon,
  folderPlacement,
  IconButton,
  menuKeyPosition,
  Modal,
  moveByPointer,
  rowInsertion,
  SelectField,
  type InsertSide,
  type MenuItem,
} from "./ui";
import { folderTree, type Folder, type MoveFolder } from "./folders";
import { PasswordInput } from "./PasswordInput";
import { localCalendarDate, rollExpiry, type ExpiryRenewal } from "./expiry";
import { AssetsOverview } from "./AssetsOverview";
import { jumpHostCandidates, jumpHostLabel } from "./sshJump";

const ENV_COLOR_TAGS = [
  { value: "", label: "默认" },
  { value: "prod", label: "生产" },
  { value: "staging", label: "预发" },
  { value: "test", label: "测试" },
  { value: "dev", label: "开发" },
] as const;

const ENV_COLOR_LABELS: Record<string, string> = {
  prod: "生产环境",
  staging: "预发环境",
  test: "测试环境",
  dev: "开发环境",
};

export function HostDialog({ initial, group, folders, hosts, ssh, dismiss, save, test }: {
  initial: Host | null; group?: string; folders: Folder[]; hosts: Host[]; ssh: Preferences["ssh"]; dismiss: () => void; save: (host: Host) => void;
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
  const [selectedJump, setSelectedJump] = useState(initial?.jumpHost ?? "");
  const [colorTag, setColorTag] = useState(initial?.colorTag ?? "");
  const [dialogTab, setDialogTab] = useState<"connect" | "more">("connect");
  const folderOrder = new Map<string, number>();
  tree.descendants().forEach(({ id: gid }, idx) => folderOrder.set(gid, idx));
  const jumpOptions = [
    { value: "", label: "直连" },
    ...jumpHostCandidates(profile, hosts)
      .slice()
      .sort((a, b) => (folderOrder.get(a.group) ?? 9999) - (folderOrder.get(b.group) ?? 9999))
      .map((h) => ({
        value: h.id,
        label: `${h.name} (${h.username}@${h.hostname}:${h.port})`,
        group: (h.group && tree.label(h.group)) || "未分组",
      })),
  ];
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
      jumpHost: selectedJump && jumpOptions.some((o) => o.value === selectedJump) ? selectedJump : undefined,
      colorTag: colorTag || undefined,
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
      <div className="host-dialog-tabs" role="tablist" aria-label="主机配置分页">
        <button type="button" role="tab" aria-selected={dialogTab === "connect"} className={dialogTab === "connect" ? "active" : undefined} onClick={() => setDialogTab("connect")}>
          连接与认证
        </button>
        <button type="button" role="tab" aria-selected={dialogTab === "more"} className={dialogTab === "more" ? "active" : undefined} onClick={() => setDialogTab("more")}>
          跳板与信息
          {(selectedJump || expiresAt || colorTag) && <i className="host-tab-dot" aria-hidden="true" />}
        </button>
      </div>
      <div className="form-contents">
      <fieldset className="form-grid" disabled={pending} hidden={dialogTab !== "connect"}>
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
      </fieldset>
      {auth !== "agent" && <label className="checkbox form-note" hidden={dialogTab !== "connect"}><input type="checkbox" name="remember" defaultChecked disabled={pending} />将输入的凭据保存到系统凭据库</label>}
      <fieldset className="form-grid" disabled={pending} hidden={dialogTab !== "more"}>
        <div className="auth-field form-wide"><span>环境颜色</span>
          <div className="db-color-tags" role="radiogroup" aria-label="环境颜色">
            {ENV_COLOR_TAGS.map((tag) => (
              <button
                key={tag.value || "none"}
                type="button"
                className={"db-color-chip" + (colorTag === tag.value ? " active" : "")}
                data-tag={tag.value || "none"}
                onClick={() => setColorTag(tag.value)}
              >
                <span className="db-color-dot" data-tag={tag.value || "none"} />
                {tag.label}
              </button>
            ))}
          </div>
        </div>
        <div className="auth-field form-wide"><span>跳板机（ProxyJump）</span>
          <SelectField label="跳板机" value={selectedJump} options={jumpOptions} change={setSelectedJump} />
        </div>
        <label>到期时间<input type="date" value={expiresAt} onChange={(event) => {
          setExpiresAt(event.target.value);
          if (!event.target.value) setExpiryPeriod("off");
        }} /></label>
        <div className="auth-field"><span>到期日自动顺延</span>
          <SelectField label="到期日自动顺延" value={expiryPeriod} disabled={!expiresAt} change={setExpiryPeriod}
            options={[{ value: "off", label: "关闭" }, { value: "monthly", label: "每月" }, { value: "yearly", label: "每年" }]} />
        </div>
        <label className="form-wide">备注<input name="note" maxLength={240} defaultValue={initial?.note} /></label>
      </fieldset>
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

export function Assets({ hosts, folders, selected, connectedCounts, transferring, expandedFolders, setExpandedFolders, onPick, onCopyHost, actions,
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
  const [onlineOnly, setOnlineOnly] = useState(false);
  const tree = folderTree(folders);
  const groups = new Map<string, Host[]>();
  const empty = !hosts.length && !folders.length;
  const query = filter.trim().toLocaleLowerCase();
  const filtering = Boolean(query) || onlineOnly;
  for (const host of hosts) {
    if (onlineOnly && (connectedCounts.get(host.id) ?? 0) === 0) continue;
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
  if (filtering) {
    for (const folder of folders) {
      if (groups.has(folder.id) || (!onlineOnly && query && tree.label(folder.id).toLocaleLowerCase().includes(query))) {
        for (const ancestor of tree.lineage(folder.id)) visible.add(ancestor.id);
      }
    }
  }
  const noMatches = !ungrouped.length && !(filtering ? visible.size : folders.length);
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
        title={host.name + " · " + host.username + "@" + host.hostname + ":" + host.port + (jumpHostLabel(host, hosts) ? " · " + jumpHostLabel(host, hosts) : "") + "（双击新建会话）"}>
        <span className={"host-badge" + (isConnected ? " connected" : "")} aria-hidden="true">
          <Terminal size={14} />
        </span>
        <span className="host-meta">
          <strong>{host.name}</strong>
          {jumpHostLabel(host, hosts) && (
            <small className="asset-jump-badge" title={jumpHostLabel(host, hosts)}>
              ↗ {jumpHostLabel(host, hosts).replace(/^经由\s*/, "")}
            </small>
          )}
        </span>
        {transferring.has(host.id) && <Files size={12} className="transfer-active" role="img" aria-label="传输中" />}
        {isConnected && sessionCount > 1 && (
          <span className="host-live" role="img" aria-label={`已连接 ${sessionCount} 个会话`} title={`已连接 ${sessionCount} 个会话`}>
            <span className="mono">{sessionCount}</span>
          </span>
        )}
        {host.colorTag && (
          <span
            className="db-color-dot host-env-dot"
            data-tag={host.colorTag}
            role="img"
            aria-label={ENV_COLOR_LABELS[host.colorTag] ?? host.colorTag}
            title={ENV_COLOR_LABELS[host.colorTag] ?? host.colorTag}
          />
        )}
      </button>
      <button type="button" className="icon host-copy" aria-label={`复制 ${host.username}@${host.hostname}:${host.port}`} title={`复制 ${host.username}@${host.hostname}:${host.port}`}
        onClick={(event) => { event.stopPropagation(); onCopyHost(host); }}><Copy size={13} /></button>
      <ActionMenu label={host.name + " 操作"} context={context?.id === host.id ? context : undefined}
        restoreFocus={() => context?.opener?.focus()}
        onDismiss={() => setContext((current) => current?.id === host.id ? undefined : current)} items={actions(host)} />
    </div>;
  }
  function folderRow(folder: Folder) {
    const { id: group, name } = folder;
    if (filtering && !visible.has(group)) return null;
    const children = groups.get(group) ?? [];
    const count = folderCounts.get(group) ?? 0;
    const subfolders = tree.children(group);
    const expanded = filtering || expandedFolders[group] === true;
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
    {!empty && <div className="asset-filter">
      <Search size={15} />
      <input value={filter} onChange={(event) => { setFilter(event.target.value); setContext(undefined); }} placeholder="搜索主机、IP 或分组" aria-label="搜索资产列表" />
      <button
        type="button"
        className={"asset-online-toggle" + (onlineOnly ? " active" : "")}
        aria-pressed={onlineOnly}
        title={onlineOnly ? "显示全部主机" : "仅看已连接主机"}
        aria-label={onlineOnly ? "显示全部主机" : "仅看已连接主机"}
        onClick={() => setOnlineOnly((v) => !v)}
      >
        <Radio size={13} />
      </button>
    </div>}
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

export type Prompt =
  | { kind: "trust"; paneId: string; host: Host; fingerprint: string; changed?: boolean; finish: (value: boolean) => void }
  | { kind: "credential"; paneId: string; host: Host; reason: string | null; finish: (value?: Auth) => void };

export function CredentialPrompt({ prompt, done }: { prompt: Extract<Prompt, { kind: "credential" }>; done: (auth?: Auth) => void }) {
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

export type BroadcastTarget = { id: string; name: string; path?: string; online: boolean; current: boolean };

export function BroadcastDialog({ panes, dismiss, apply }: {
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
