import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Columns3, FileUp, FolderPlus, Github, Grid2X2, Home, List, Plus, RefreshCw, Search, Server, Zap } from "lucide-react";
import { hasDesktop, hostDragType, request, rootGroup } from "./data";
import type { Host } from "./data";
import { ActionMenu, EmptyCard, folderDrop, FolderIcon, IconButton, menuKeyPosition, moveByPointer } from "./ui";
import type { MenuItem } from "./ui";

type LatencyResult = { status: "measured"; milliseconds: number } | { status: "timedOut" | "unreachable" };
type Latency = LatencyResult | { status: "checking" };
const endpointKey = (host: Host) => JSON.stringify([host.id, host.hostname, host.port]);

export function useAssetLatency() {
  const [values, setValues] = useState<Record<string, Latency>>({});
  const pending = useRef(new Map<string, Promise<LatencyResult>>());
  // Keep all latency requests at four concurrent connections, including single-host actions.
  const lanes = useRef(Array.from({ length: 4 }, () => Promise.resolve()));
  const nextLane = useRef(0);
  async function measure(hosts: Host[]) {
    const jobs = hosts.map((host) => {
      const key = endpointKey(host);
      const active = pending.current.get(key);
      if (active) return active;
      const index = nextLane.current++ % lanes.current.length;
      setValues((current) => ({ ...current, [key]: { status: "checking" } }));
      const job = lanes.current[index].then(() => request<LatencyResult>("measure_ssh_latency", { hostname: host.hostname, port: host.port }))
        .catch((): LatencyResult => ({ status: "unreachable" })).then((result) => {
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
  }
  return { get: (host: Host) => values[endpointKey(host)], measure };
}

type Props = {
  shown: boolean;
  hosts: Host[];
  folders: string[];
  connected: ReadonlySet<string>;
  connect: (host: Host) => void;
  actions: (host: Host) => MenuItem[];
  latency: ReturnType<typeof useAssetLatency>;
  searchRef: RefObject<HTMLInputElement | null>;
  view: "list" | "grid";
  details: boolean;
  setView: (view: Props["view"]) => void;
  setDetails: (details: boolean) => void;
  add: (group?: string) => void;
  addFolder: () => void;
  renameFolder: (group: string) => void;
  deleteFolder: (group: string) => void;
  moveHost: (id: string, folder: string) => void;
  openImport: () => void;
  openSync: () => void;
  openCommands: () => void;
};

type SortKey = "name" | "latency" | "createdAt" | "expiresAt";
type Anchor = { key: string; x: number; y: number; opener?: HTMLButtonElement };

function address(host: Host) {
  const hostname = host.hostname.includes(":") && !host.hostname.startsWith("[") ? "[" + host.hostname + "]" : host.hostname;
  return hostname + ":" + host.port;
}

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
  return <span className={"asset-delay " + (latency?.status === "timedOut" || latency?.status === "unreachable" ? "unavailable" : "muted")}>
    {latency?.status === "checking" ? "测量中…" : latency?.status === "timedOut" ? "超时" : latency?.status === "unreachable" ? "不可达" : "待测"}
  </span>;
}

export function AssetsOverview({ shown, hosts, folders, connected, connect, actions, latency, searchRef, add, addFolder, renameFolder,
  deleteFolder, moveHost, openSync, openCommands, openImport, view, details, setView, setDetails }: Props) {
  const [group, setGroup] = useState(rootGroup);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>();
  const [menu, setMenu] = useState<Anchor>();
  const groups = [...new Set([...folders, ...hosts.map((host) => host.group)])].filter((item) => item !== rootGroup);
  const currentGroup = groups.includes(group) ? group : rootGroup;
  const query = filter.trim().toLocaleLowerCase();
  const currentFolders = currentGroup === rootGroup ? groups.filter((folder) => !query || folder.toLocaleLowerCase().includes(query)) : [];
  const visibleHosts = hosts.filter((host) => query ? [host.name, host.hostname, host.username, host.group, host.note ?? ""]
    .some((field) => field.toLocaleLowerCase().includes(query)) : host.group === currentGroup);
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
    setGroup(folder);
    setFilter("");
    setMenu(undefined);
  }
  const parent = currentGroup !== rootGroup && !query;
  const empty = !hosts.length && !groups.length;
  const hasOptionalColumns = details && view === "list";
  const folderMenu = (folder: string): MenuItem[] => [
    { label: "打开文件夹", action: () => browse(folder) },
    { label: "在此文件夹添加主机", action: () => add(folder) },
    { label: "重命名文件夹", action: () => renameFolder(folder) },
    { label: "删除文件夹", action: () => deleteFolder(folder), danger: true },
  ];
  function context(key: string, content: ReactNode, onClick: () => void, items: MenuItem[], label: string, drag = false) {
    return <div className="asset-name-cell" onContextMenu={(event) => {
      event.preventDefault();
      event.stopPropagation();
      setMenu({ key, x: event.clientX, y: event.clientY, opener: event.currentTarget.querySelector("button") ?? undefined });
    }}>
      <button type="button" className="asset-entry-name" onClick={onClick} title={label}
        {...(drag ? moveByPointer(hostDragType, key) : {})}
        aria-keyshortcuts="Shift+F10" onKeyDown={(event) => {
          const point = menuKeyPosition(event);
          if (point) setMenu({ ...point, key });
        }}>{content}</button>
      <ActionMenu label={label + " 操作"} contextOnly context={menu?.key === key ? menu : undefined}
        restoreFocus={() => menu?.opener?.focus()} items={items} />
    </div>;
  }
  function hostName(host: Host) {
    return context(host.id, <><Server size={15} /><span>{host.name}</span>
      {connected.has(host.id) && <i className="status-dot connected" role="img" aria-label="已有连接" title="已有连接" />}</>,
      () => connect(host), actions(host), host.name, true);
  }
  function sortHeader(key: SortKey, label: string, cls?: string) {
    const current = sort?.key === key ? sort : undefined;
    return <th scope="col" className={cls} aria-sort={current ? current.descending ? "descending" : "ascending" : undefined}>
      <button type="button" className="asset-sort" onClick={() => setSort({ key, descending: current ? !current.descending : false })}>
        {label}{current && (current.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    </th>;
  }
  function entryContext(key: string, event: React.MouseEvent<HTMLElement>) {
    event.preventDefault();
    setMenu({ key, x: event.clientX, y: event.clientY,
      opener: event.currentTarget.querySelector<HTMLButtonElement>(".asset-entry-name") ?? undefined });
  }
  const blankAssetColumns = <>
    <td className="asset-col-latency"></td><td className="asset-col-address"></td><td className="asset-col-user"></td>
    {hasOptionalColumns && <><td className="asset-col-date"></td><td className="asset-col-date"></td><td className="asset-col-note"></td></>}
  </>;
  const parentLink = <button className="asset-entry-name" type="button" onClick={() => browse(rootGroup)} aria-label="返回上一级" title="返回上一级">
    <FolderIcon /><span>..</span>
  </button>;

  return <section className="assets-overview asset-workbench" id="assets-workbench" aria-label="资产列表" hidden={!shown}>
    <header className="asset-workbench-toolbar">
      <div className="asset-location" {...folderDrop(hostDragType, (id) => moveHost(id, rootGroup))}>
        {currentGroup !== rootGroup && <><button type="button" className="asset-entry-name" onClick={() => browse(rootGroup)}><Home size={15} />全部资产</button><ChevronRight size={13} /></>}
        <h2 title={currentGroup}>{currentGroup === rootGroup ? "全部资产" : currentGroup}</h2>
      </div>
      <div className="asset-toolbar-actions">
        <label className="asset-filter"><Search size={15} /><input type="search" ref={searchRef} aria-label="搜索资产工作台"
          placeholder="名称、地址或用户" value={filter} onChange={(event) => { setFilter(event.target.value); setMenu(undefined); }} /></label>
        <div className="asset-view-switch" role="group" aria-label="资产显示方式">
          <IconButton label="列表视图" active={view === "list"} onClick={() => setView("list")}><List size={16} /></IconButton>
          <IconButton label="网格视图" active={view === "grid"} onClick={() => setView("grid")}><Grid2X2 size={16} /></IconButton>
        </div>
        {view === "list" && <IconButton label="显示或隐藏创建时间、到期时间和备注" active={details} onClick={() => setDetails(!details)}><Columns3 size={16} /></IconButton>}
        <IconButton label={checking ? "正在测量延迟" : "测量当前列表的服务器延迟"} disabled={!hasDesktop || !visibleHosts.length || checking}
          onClick={() => { void latency.measure(visibleHosts); }}><RefreshCw size={16} className={checking ? "spin" : undefined} /></IconButton>
        <IconButton label="新建资产文件夹" onClick={addFolder}><FolderPlus size={17} /></IconButton>
        <IconButton label="导入 SSH 配置" onClick={openImport}><FileUp size={16} /></IconButton>
        <button type="button" className="pill primary" onClick={() => add(currentGroup)}><Plus size={15} />添加 SSH</button>
      </div>
    </header>
    {empty ? <div className="asset-workbench-empty">
      <EmptyCard icon={<Server size={21} />} title="还没有服务器" text="添加 SSH 主机，或导入本机已有的 OpenSSH 配置。">
        <div className="empty-actions">
          <button type="button" className="pill" onClick={openImport}><FileUp size={14} />导入配置</button>
          <button type="button" className="pill" onClick={openSync}><Github size={14} />从 GitHub 恢复</button>
          <button type="button" className="pill" onClick={openCommands}><Zap size={14} />打开快捷指令库</button>
        </div>
      </EmptyCard>
    </div> : <div className="asset-workbench-scroll">
      {view === "list" ? <table className={"asset-table" + (hasOptionalColumns ? " extra-columns" : "")}>
        <thead><tr>{sortHeader("name", "名称")}{sortHeader("latency", "延迟", "asset-col-latency")}
          <th scope="col" className="asset-col-address">主机地址</th><th scope="col" className="asset-col-user">用户</th>
          {hasOptionalColumns && <>{sortHeader("createdAt", "创建时间", "asset-col-date")}{sortHeader("expiresAt", "到期时间", "asset-col-date")}
            <th scope="col" className="asset-col-note">备注</th></>}
        </tr></thead>
        <tbody>
          {parent && <tr {...folderDrop(hostDragType, (id) => moveHost(id, rootGroup))}><td>{parentLink}</td>{blankAssetColumns}</tr>}
          {currentFolders.map((folder) => <tr key={folder} onContextMenu={(event) => entryContext("folder:" + folder, event)}
            {...folderDrop(hostDragType, (id) => moveHost(id, folder))}><td>
            {context("folder:" + folder, <><FolderIcon /><span>{folder}</span></>, () => browse(folder), folderMenu(folder), folder)}
          </td>{blankAssetColumns}</tr>)}
          {visibleHosts.map((host) => <tr key={host.id} onContextMenu={(event) => entryContext(host.id, event)}>
            <td>{hostName(host)}</td><td className="asset-col-latency"><LatencyValue latency={latency.get(host)} /></td>
            <td className="asset-col-address mono" title={address(host)}>{address(host)}</td>
            <td className="asset-col-user" title={host.username}>{host.username}</td>
            {hasOptionalColumns && <><td className="asset-col-date mono">{createdDate(host.createdAt)}</td>
              <td className="asset-col-date mono">{host.expiresAt || "—"}</td><td className="asset-col-note" title={host.note}>{host.note || "—"}</td></>}
          </tr>)}
        </tbody>
      </table> : <div className="asset-card-grid">
        {parent && <div className="asset-card folder" {...folderDrop(hostDragType, (id) => moveHost(id, rootGroup))}>{parentLink}</div>}
        {currentFolders.map((folder) => <div className="asset-card folder" key={folder} onContextMenu={(event) => entryContext("folder:" + folder, event)}
          {...folderDrop(hostDragType, (id) => moveHost(id, folder))}>
          {context("folder:" + folder, <><FolderIcon /><span>{folder}</span></>, () => browse(folder), folderMenu(folder), folder)}
          <span className="muted">{hosts.filter((host) => host.group === folder).length} 台服务器</span>
        </div>)}
        {visibleHosts.map((host) => <article key={host.id} className="asset-card" onContextMenu={(event) => entryContext(host.id, event)}>
          <div className="asset-card-heading">{hostName(host)}<LatencyValue latency={latency.get(host)} /></div>
          <span className="asset-card-address mono muted" title={host.username + "@" + address(host)}>{host.username}@{address(host)}</span>
          {query && host.group !== rootGroup && <span className="muted">{host.group}</span>}
        </article>)}
      </div>}
      {!currentFolders.length && !visibleHosts.length && <EmptyCard icon={query ? <Search size={18} /> : <Server size={18} />}
        title={query ? "没有匹配的服务器" : "此文件夹还没有服务器"}>
        <button type="button" className="pill" onClick={() => query ? setFilter("") : add(currentGroup)}>{query ? "清空搜索" : "添加 SSH 主机"}</button>
      </EmptyCard>}
    </div>}
    <footer className="asset-workbench-footer"><span>{currentFolders.length ? currentFolders.length + " 个文件夹 · " : ""}{visibleHosts.length} 台服务器</span>
      {checking && <span role="status">正在测量延迟</span>}</footer>
  </section>;
}
