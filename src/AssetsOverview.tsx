import { Columns3, Star, Clock3, Radio, Folders, Trash2 } from "lucide-react";
import { matchRank, readIds, remember, searchTerms } from "./workspaceSearch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, FileUp, FolderPlus, Github, Home, Import, Plus, RefreshCw, Search, Server, Zap } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { assetFolderDragType, hasDesktop, hostDragType, request, rootGroup } from "./data";
import type { Host } from "./data";
import { ActionMenu, EmptyCard, folderDrop, FolderIcon, folderPlacement, IconButton, menuKeyPosition, moveByPointer, rowInsertion } from "./ui";
import type { InsertSide, MenuItem } from "./ui";
import { folderTree } from "./folders";
import { jumpHostLabel } from "./sshJump";
import type { Folder, MoveFolder } from "./folders";

type LatencyResult = { status: "measured"; milliseconds: number } | { status: "timedOut" | "unreachable" };
type Latency = LatencyResult | { status: "checking" };
const endpointKey = (host: Host) => JSON.stringify([host.id, host.hostname, host.port]);

export function useAssetLatency() {
  const [values, setValues] = useState<Record<string, Latency>>({});
  const pending = useRef(new Map<string, Promise<LatencyResult>>());
  // Keep all latency requests at four concurrent connections, including single-host actions.
  const lanes = useRef(Array.from({ length: 4 }, () => Promise.resolve()));
  const nextLane = useRef(0);
  const measured = useRef(new Set<string>());
  const measure = useCallback(async (hosts: Host[]) => {
    const jobs = hosts.map((host) => {
      const key = endpointKey(host);
      const active = pending.current.get(key);
      if (active) return active;
      const index = nextLane.current++ % lanes.current.length;
      setValues((current) => ({ ...current, [key]: { status: "checking" } }));
      const job = lanes.current[index].then(() => request<LatencyResult>("measure_ssh_latency", { hostname: host.hostname, port: host.port }))
        .catch((): LatencyResult => ({ status: "unreachable" })).then((result) => {
          measured.current.add(key);
          pending.current.delete(key);
          setValues((current) => ({ ...current, [key]: result }));
          return result;
        });
      pending.current.set(key, job);
      lanes.current[index] = job.then(() => undefined);
      return job;
    });
    const [first] = await Promise.all(jobs);
    return first;
  }, []);
  const measureMissing = useCallback((hosts: Host[]) => {
    const unmeasured = hosts.filter((host) => {
      const key = endpointKey(host);
      return !measured.current.has(key) && !pending.current.has(key);
    });
    if (unmeasured.length) void measure(unmeasured);
  }, [measure]);
  return { get: (host: Host) => values[endpointKey(host)], measure, measureMissing };
}

type Props = {
  shown: boolean;
  hosts: Host[];
  folders: Folder[];
  connected: ReadonlySet<string>;
  connect: (host: Host) => void;
  actions: (host: Host) => MenuItem[];
  latency: ReturnType<typeof useAssetLatency>;
  searchRef: RefObject<HTMLInputElement | null>;
  add: (group?: string) => void;
  addFolder: (parent?: string) => void;
  renameFolder: (group: string) => void;
  deleteFolder: (group: string) => void;
  moveFolder: MoveFolder;
  moveHost: (id: string, folder: string, target?: { id: string; side: InsertSide }) => void;
  openImport: () => void;
  openSync: () => void;
  openCommands: () => void;
};

type SortKey = "name" | "latency" | "hostname" | "port" | "createdAt" | "expiresAt";
type Anchor = { key: string; x: number; y: number; opener?: HTMLButtonElement };

function createdDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

function LatencyValue({ latency }: { latency?: Latency }) {
  if (latency?.status === "measured") {
    const ms = latency.milliseconds;
    return <span className={"mono asset-delay " + (ms < 100 ? "fast" : ms < 250 ? "slow" : "high")}
      title="到 SSH 端口的 TCP 建连耗时">{ms}<small> ms</small></span>;
  }
  if (latency?.status === "timedOut" || latency?.status === "unreachable") {
    return <span className="asset-delay unavailable">{latency.status === "timedOut" ? "超时" : "不可达"}</span>;
  }
  const label = latency?.status === "checking" ? "正在测量延迟" : "尚未测量延迟";
  return <span className="asset-delay muted" role="img" aria-label={label} title={label}>…</span>;
}

export function AssetsOverview({ shown, hosts, folders, connected, connect, actions, latency, searchRef, add, addFolder, renameFolder,
  deleteFolder, moveFolder, moveHost, openSync, openCommands, openImport }: Props) {
  const [fullColumns, setFullColumns] = useState(false);
  const [scope, setScope] = useState<"folders" | "stars" | "recent" | "online">("folders");
  const [stars, setStars] = useState(() => readIds("kavro.stars"));
  const [recent, setRecent] = useState(() => readIds("kavro.recent"));
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const added = [...connected].filter(id => !previous.current.has(id));
    previous.current = new Set(connected);
    if (added.length) setRecent(ids => added.reduce(remember, ids));
  }, [connected]);
  useEffect(() => {
    try {
      localStorage.setItem("kavro.stars", JSON.stringify(stars));
      localStorage.setItem("kavro.recent", JSON.stringify(recent));
    } catch { /* Keep the current window usable when storage is disabled. */ }
  }, [stars, recent]);
  const starred = useMemo(() => new Set(stars), [stars]);
  const [group, setGroup] = useState(rootGroup);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>();
  const [menu, setMenu] = useState<Anchor>();
  const tree = useMemo(() => folderTree(folders), [folders]);
  const currentGroup = tree.byId.has(group) ? group : rootGroup;
  const parentGroup = tree.parents.get(currentGroup) ?? rootGroup;
  const breadcrumbs = tree.lineage(currentGroup);
  const query = filter.trim().toLocaleLowerCase();
  const globalView = scope !== "folders";
  const currentFolders = globalView ? [] : query
    ? tree.descendants().filter((folder) => tree.label(folder.id).toLocaleLowerCase().includes(query))
    : tree.children(currentGroup === rootGroup ? undefined : currentGroup);
  const [copiedId, setCopiedId] = useState<string>();
  const copyTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);
  function copyHostIp(e: MouseEvent, host: Host) {
    e.stopPropagation();
    const copy = hasDesktop
      ? writeText(host.hostname)
      : navigator.clipboard?.writeText(host.hostname);
    void Promise.resolve(copy)
      .then(() => {
        setCopiedId(host.id);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedId(undefined), 1500);
      })
      .catch((err) => console.warn("复制主机地址失败:", err));
  }
  const matchingHosts = useMemo(() => {
    const terms = searchTerms(query);
    const ranks = new Map<string, number>();
    const result = hosts.filter(host => {
      if (scope === "online" && !connected.has(host.id)) return false;
      if (scope === "recent" && !recent.includes(host.id)) return false;
      if (scope === "stars" && !starred.has(host.id)) return false;
      if (!terms.length) return scope !== "folders" || host.group === currentGroup;
      const rank = matchRank(terms, host.name, host.hostname, host.username, String(host.port), tree.label(host.group), host.note ?? "");
      ranks.set(host.id, rank);
      return Number.isFinite(rank);
    });
    if (terms.length) result.sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
    else if (scope === "recent") result.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
    return result;
  }, [hosts, query, currentGroup, tree, scope, connected, recent, starred]);
  const { measureMissing } = latency;
  useEffect(() => {
    if (shown && hasDesktop) measureMissing(matchingHosts);
  }, [shown, matchingHosts, measureMissing]);
  const visibleHosts = sort ? [...matchingHosts] : matchingHosts;
  if (sort) {
    const value = (host: Host) => {
      if (sort.key !== "latency") return host[sort.key];
      const status = latency.get(host);
      return status?.status === "measured" ? status.milliseconds : undefined;
    };
    visibleHosts.sort((a, b) => {
      const first = value(a);
      const second = value(b);
      if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined);
      const order = typeof first === "number" && typeof second === "number"
        ? first - second : String(first).localeCompare(String(second), "zh-CN", { numeric: true });
      return sort.descending ? -order : order;
    });
  }
  const checking = visibleHosts.some((host) => latency.get(host)?.status === "checking");
  useEffect(() => { if (!shown) setMenu(undefined); }, [shown]);
  function browse(folder: string) {
    setMenu(undefined);
    setGroup(folder);
    setFilter("");
  }
  const parent = !globalView && currentGroup !== rootGroup && !query;
  const empty = !hosts.length && !folders.length;
  const folderMenu = (folder: string): MenuItem[] => [
    { label: "打开文件夹", action: () => browse(folder) },
    { label: "新建主机", action: () => add(folder) },
    { label: "新建子文件夹", action: () => addFolder(folder) },
    { label: "重命名文件夹", action: () => renameFolder(folder) },
    { label: "删除文件夹", action: () => deleteFolder(folder), danger: true },
  ];
  function context(key: string, content: ReactNode, onClick: () => void, items: MenuItem[], label: string, type: string) {
    return <>
      <button type="button" className="asset-entry-name" onClick={(event) => { if (type !== hostDragType || event.detail === 0) onClick(); }}
        onDoubleClick={type === hostDragType ? onClick : undefined} title={label}
        aria-keyshortcuts="Shift+F10" onKeyDown={(event) => {
          const point = menuKeyPosition(event);
          if (point) setMenu({ ...point, key });
        }}>{content}</button>
      <ActionMenu label={label + " 操作"} contextOnly context={menu?.key === key ? menu : undefined}
        restoreFocus={() => menu?.opener?.focus()} onDismiss={() => setMenu((current) => current?.key === key ? undefined : current)}
        items={items} />
    </>;
  }
  function hostName(host: Host) {
    const jumpLabel = jumpHostLabel(host, hosts);
    const isConnected = connected.has(host.id);
    const envNames: Record<string, string> = { prod: "生产环境", staging: "预发环境", test: "测试环境", dev: "开发环境" };
    return context(host.id, <><Server size={15} className={isConnected ? "asset-connected-icon" : undefined} /><span>{host.name}</span>
      {jumpLabel && <small className="asset-jump-badge" title={jumpLabel}>↗ {jumpLabel.replace(/^经由\s*/, "")}</small>}
      {host.colorTag && <span className="db-color-dot" data-tag={host.colorTag} role="img" aria-label={envNames[host.colorTag] ?? host.colorTag} title={envNames[host.colorTag] ?? host.colorTag} />}</>,
      () => connect(host), actions(host), host.name, hostDragType);
  }
  function sortHeader(key: SortKey, label: string, className?: string) {
    const current = sort?.key === key ? sort : undefined;
    return <th role="columnheader" scope="col" className={className} aria-sort={current ? current.descending ? "descending" : "ascending" : undefined}>
      <button type="button" className="asset-sort" onClick={() => setSort({ key, descending: current ? !current.descending : false })}>
        {label}{current && (current.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    </th>;
  }
  function entryContext(key: string, event: MouseEvent<HTMLTableRowElement>) {
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    setMenu({ key, x: event.clientX, y: event.clientY,
      opener: event.currentTarget.querySelector<HTMLButtonElement>(".asset-entry-name") ?? undefined });
  }
  function activateRow(event: MouseEvent<HTMLTableRowElement>, action: () => void) {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest("button, a, input")) return;
    const selection = window.getSelection();
    if (event.type !== "dblclick" && selection?.anchorNode && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
    action();
  }
  const parentLink = <button className="asset-entry-name" type="button" onClick={() => browse(parentGroup)} aria-label="返回上一级" title="返回上一级">
    <FolderIcon /><span>..</span>
  </button>;

  return <section className="assets-overview asset-workbench" data-full-columns={fullColumns} id="assets-workbench" aria-label="资产列表" hidden={!shown}>
    <header className="asset-workbench-toolbar">
      <div className="asset-location" {...folderDrop(hostDragType, (id) => moveHost(id, rootGroup),
        folderPlacement(assetFolderDragType, tree, undefined, moveFolder, true))}>
        {globalView ? <h2>全部资产</h2> : breadcrumbs.length ? <>
          <button type="button" className="asset-entry-name" onClick={() => browse(rootGroup)}><Home size={15} />全部资产</button>
          {breadcrumbs.map((folder) => <div key={folder.id} className="asset-location-step">
            <ChevronRight size={13} />
            {folder.id === currentGroup ? <h2 title={folder.name}>{folder.name}</h2>
              : <button type="button" className="asset-entry-name" title={folder.name} onClick={() => browse(folder.id)}>{folder.name}</button>}
          </div>)}
        </> : <h2>全部资产</h2>}
      </div>
      <div className="asset-toolbar-actions">
        <label className="asset-filter"><Search size={15} /><input type="search" ref={searchRef} aria-label="搜索资产工作台"
          placeholder="名称、地址或用户" value={filter}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && query && visibleHosts.length === 1) {
              event.preventDefault();
              connect(visibleHosts[0]);
            }
          }} onChange={(event) => { setFilter(event.target.value); setMenu(undefined); }} /></label>
        <IconButton label={checking ? "正在测量延迟" : "测量当前列表的服务器延迟"} disabled={!hasDesktop || !visibleHosts.length || checking}
          onClick={() => { void latency.measure(visibleHosts); }}><RefreshCw size={16} className={checking ? "spin" : undefined} /></IconButton>
        <IconButton label="新建资产文件夹" onClick={() => addFolder(currentGroup === rootGroup ? undefined : currentGroup)}><FolderPlus size={17} /></IconButton>
        <IconButton label="导入 SSH 配置" onClick={openImport}><Import size={17} /></IconButton>
        <button type="button" className="pill primary" onClick={() => add(currentGroup)}><Plus size={15} />添加 SSH</button>
      </div>
    </header>
    {!empty && <nav className="workspace-scopes" aria-label="资产视图">
      {([
        ["folders", "目录", Folders], ["stars", "收藏", Star],
        ["recent", "最近", Clock3], ["online", "已连接", Radio],
      ] as const).map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={scope === id}
        onClick={() => { setScope(id); setSort(undefined); setMenu(undefined); }}>
        <Icon size={14} />{label}
      </button>)}
      <span role="status">{visibleHosts.length} 台</span>
      <button type="button" className="workspace-columns" aria-label="显示完整列" title={fullColumns ? "自动适配列宽" : "显示完整列"}
        aria-pressed={fullColumns} onClick={() => setFullColumns(value => !value)}><Columns3 size={15} /></button>
      {scope === "recent" && recent.length > 0 && <IconButton label="清空最近记录" onClick={() => setRecent([])}><Trash2 size={14} /></IconButton>}
    </nav>}
    {empty ? <div className="asset-workbench-empty">
      <EmptyCard icon={<Server size={21} />} title="还没有服务器" text="添加 SSH 主机，或导入已有的 SSH 配置。">
        <div className="empty-actions">
          <button type="button" className="pill" onClick={openImport}><FileUp size={14} />导入配置</button>
          <button type="button" className="pill" onClick={openSync}><Github size={14} />从 GitHub 恢复</button>
          <button type="button" className="pill" onClick={openCommands}><Zap size={14} />打开快捷指令库</button>
        </div>
      </EmptyCard>
    </div> : <div className="asset-workbench-scroll">
      <table className="asset-table" role="table" aria-label="资产列表">
        <thead role="rowgroup"><tr role="row">
          {sortHeader("name", "名称")}{sortHeader("latency", "延迟")}
          {sortHeader("hostname", "主机地址", "asset-address")}{sortHeader("port", "端口", "asset-port")}<th role="columnheader" scope="col">用户</th>
          {sortHeader("createdAt", "创建时间")}{sortHeader("expiresAt", "到期时间")}
          <th role="columnheader" scope="col">备注</th>
        </tr></thead>
        <tbody role="rowgroup">
          {parent && <tr role="row" className="asset-directory" onClick={(event) => activateRow(event, () => browse(parentGroup))}
            {...folderDrop(hostDragType, (id) => moveHost(id, parentGroup),
              folderPlacement(assetFolderDragType, tree, parentGroup === rootGroup ? undefined : parentGroup, moveFolder, true))}>
            <td role="cell" colSpan={8}>{parentLink}</td></tr>}
          {currentFolders.map((folder) => <tr role="row" className="asset-directory" key={folder.id} onContextMenu={(event) => entryContext(folder.id, event)}
            onClick={(event) => activateRow(event, () => browse(folder.id))}
            {...moveByPointer(assetFolderDragType, folder.id)}
            {...folderDrop(hostDragType, (id) => moveHost(id, folder.id),
              folderPlacement(assetFolderDragType, tree, folder.id, moveFolder))}><td role="cell" colSpan={8}>
            {context(folder.id, <><FolderIcon /><span>{query ? tree.label(folder.id) : folder.name}</span></>, () => browse(folder.id),
              folderMenu(folder.id), folder.name, assetFolderDragType)}
          </td></tr>)}
          {visibleHosts.map((host) => <tr role="row" key={host.id} {...moveByPointer(hostDragType, host.id)}
            {...(!sort && !globalView && !query ? rowInsertion(hostDragType, host.id, (id, side) => moveHost(id, host.group, { id: host.id, side })) : {})}
            onContextMenu={(event) => entryContext(host.id, event)}
            onDoubleClick={(event) => activateRow(event, () => connect(host))}>
            <td role="cell"><div className="workspace-host">
              <button type="button" className="workspace-star" aria-pressed={starred.has(host.id)}
                title={starred.has(host.id) ? "取消收藏" : "收藏主机"} aria-label={"收藏 " + host.name}
                onPointerDown={event => event.stopPropagation()}
                onClick={() => setStars(ids => ids.includes(host.id) ? ids.filter(id => id !== host.id) : [...ids, host.id])}>
                <Star size={14} fill={starred.has(host.id) ? "currentColor" : "none"} />
              </button>{hostName(host)}
            </div></td><td role="cell"><LatencyValue latency={latency.get(host)} /></td>
            <td role="cell" className="mono asset-address" title={`点击复制 ${host.hostname}`}>
              <button
                type="button"
                className={"asset-copy-ip" + (copiedId === host.id ? " copied" : "")}
                aria-label={`复制主机地址 ${host.hostname}`}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => copyHostIp(e, host)}
              >
                <span>{host.hostname}</span>
                {copiedId === host.id ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              </button>
            </td>
            <td role="cell" className="mono asset-port" title={String(host.port)}>{host.port}</td>
            <td role="cell" title={host.username}>{host.username}</td>
            <td role="cell" className="mono">{createdDate(host.createdAt)}</td>
            <td role="cell" className="mono">{host.expiresAt || "—"}</td><td role="cell" title={host.note}>{host.note || "—"}</td>
          </tr>)}
        </tbody>
      </table>
      {!currentFolders.length && !visibleHosts.length && <EmptyCard icon={query ? <Search size={18} /> : <Server size={18} />}
        title={query ? "没有匹配的服务器" : scope === "stars" ? "暂无收藏" : scope === "online" ? "暂无连接" : scope === "recent" ? "暂无最近记录" : "此文件夹还没有服务器"}>
        <button type="button" className="pill" onClick={() => query ? setFilter("") : globalView ? setScope("folders") : add(currentGroup)}>{query ? "清空搜索" : globalView ? "返回目录" : "添加 SSH 主机"}</button>
      </EmptyCard>}
    </div>}
  </section>;
}
