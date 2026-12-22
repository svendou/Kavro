import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { createPortal } from "react-dom";
import { Activity, ArrowDownToLine, ArrowUpToLine, Copy, Cpu, MemoryStick, HardDrive, Layers, Network, Play, RefreshCw, Search, Server, Trash2, X } from "lucide-react";
import { bytes, message, request } from "./data";
import type { Host } from "./data";
import { dockerListKey, invalidateDockerLists, readDockerLists, refreshDockerList, subscribeDockerLists } from "./dockerLists";
import type { DockerItem } from "./dockerLists";
import { updateConfig } from "./settings";
import { ActionMenu, DockerIcon, IconButton, Modal, RowSkeleton, useSlidingIndicator } from "./ui";
import { DockerRun, readLaunchTemplates } from "./DockerRun";
import type { LaunchForm, LaunchTarget } from "./DockerRun";

type Metrics = {
  cpu: number | null; cpuCores: number; rxRate: number | null; txRate: number | null;
  memoryUsed: number; memoryTotal: number; diskUsed: number; diskTotal: number;
};

function Gauge({ label, value, detail, tint }: { label: string; value: number | null | undefined; detail?: string; tint: string }) {
  const gradient = useId();
  const fill = Math.max(0, Math.min(100, value ?? 0));
  return <div className="metric metric-arc">
    <span>{label}</span>
    <div className="dial">
      <svg viewBox="0 0 96 71" aria-hidden="true">
        <defs><linearGradient id={gradient} x2="1" y2="1"><stop stopColor={tint} /><stop offset="1" stopColor="var(--monitor-tail)" /></linearGradient></defs>
        <path d="M24 64 A34 34 0 1 1 72 64" pathLength="100" fill="none" stroke="var(--track)" strokeWidth="5" strokeLinecap="round" />
        {fill > 0 && <path d="M24 64 A34 34 0 1 1 72 64" pathLength="100" fill="none"
          stroke={`url(#${gradient})`} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${fill} 100`} />}
      </svg>
      <strong>{value == null ? "—" : Math.round(value) + "%"}</strong>
    </div>
    {detail && <span className="mono">{detail}</span>}
  </div>;
}

type NetworkPoint = { rx: number; tx: number };
function NetworkChart({ points }: { points: NetworkPoint[] }) {
  const rxGradient = useId();
  const txGradient = useId();
  const height = 53;
  const maximum = Math.max(1, ...points.flatMap(({ rx, tx }) => [rx, tx]));
  function curve(key: "rx" | "tx") {
    const coords = points.map((point, index) => ({
      x: 234 - (points.length - 1 - index) * 10,
      y: height - 4 - (point[key] / maximum) * 43,
    }));
    return coords.reduce((path, current, index) => {
      if (!index) return `M ${current.x} ${current.y}`;
      const prior = coords[index - 1];
      const mid = (prior.x + current.x) / 2;
      return path + ` C ${mid} ${prior.y}, ${mid} ${current.y}, ${current.x} ${current.y}`;
    }, "");
  }
  return <svg className="net-chart" viewBox={`0 0 234 ${height}`} preserveAspectRatio="none" role="img" aria-label="最近 24 次网络收发速率">
    <defs>{[[rxGradient, "var(--monitor-rx)"], [txGradient, "var(--monitor-tx)"]].map(([key, color]) => <linearGradient key={key} id={key} x2="0" y2="1">
      <stop stopColor={color} stopOpacity=".35" /><stop offset="1" stopColor={color} stopOpacity="0" />
    </linearGradient>)}</defs>
    {points.length > 1 && ([[curve("rx"), rxGradient, "var(--monitor-rx)"], [curve("tx"), txGradient, "var(--monitor-tx)"]] as const).map(([path, gradient, color]) =>
      <g key={gradient}><path d={path + ` L234 ${height} H${234 - (points.length - 1) * 10} Z`} fill={`url(#${gradient})`} />
        <path d={path} fill="none" stroke={color} vectorEffect="non-scaling-stroke" strokeWidth="1.5" /></g>)}
  </svg>;
}

const metricIcons = {
  cores: Cpu, upload: ArrowUpToLine, download: ArrowDownToLine, cpu: Activity, memory: MemoryStick, storage: HardDrive,
};

function MetricChip({ label, value, detail, tone, level, open }: {
  label: string; value: string; detail?: string; tone: keyof typeof metricIcons; level?: number | null; open: () => void;
}) {
  const tooltip = useId();
  const Icon = metricIcons[tone];
  const fill = Math.min(100, Math.max(0, level ?? 0));
  return <button type="button" className={"metric-chip " + tone} onClick={open}
    aria-label={label + " " + value + "，查看详细监控"} aria-describedby={tooltip}>
    <span className="metric-indicator" aria-hidden="true">
      <Icon size={13} />
      {level != null && <svg className="metric-mini-ring" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="10" pathLength="100" />
        <circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={fill + " 100"} />
      </svg>}
    </span>
    <strong className="mono">{value}</strong>
    <span id={tooltip} className="metric-tooltip" role="tooltip">{detail ?? label + " · 暂无监控数据"}</span>
  </button>;
}

export function Telemetry({ session, expanded, compact, compactTarget, toggle, children }: {
  session: string | null; expanded: boolean; compact: boolean; compactTarget: HTMLElement | null; toggle: () => void; children: ReactNode;
}) {
  const [result, setResult] = useState<{ session: string; metrics?: Metrics; points: NetworkPoint[]; unsupported?: boolean; error?: string }>();
  useEffect(() => {
    if (!session || (!expanded && !compact)) return;
    const id = session;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let wait = 400;
    let failures = 0;
    let points: NetworkPoint[] = [];
    async function sample() {
      try {
        const metrics = await request<Metrics | null>("host_metrics", { id });
        if (!active) return;
        if (!metrics) {
          setResult({ session: id, points: [], unsupported: true });
          return;
        }
        failures = 0;
        if (metrics.rxRate != null && metrics.txRate != null) {
          points = [...points, { rx: metrics.rxRate, tx: metrics.txRate }].slice(-24);
        }
        if (active) setResult({ session: id, metrics, points });
      } catch (error) {
        if (active) setResult({ session: id, points, error: message(error) });
        failures += 1;
        if (active && failures < 4) timer = setTimeout(sample, 5000 * 2 ** (failures - 1));
        return;
      }
      if (active) timer = setTimeout(sample, wait);
      wait = expanded ? 3000 : 8000;
    }
    timer = setTimeout(sample, 500);
    return () => { active = false; clearTimeout(timer); };
  }, [session, expanded, compact]);
  const { metrics, error, unsupported, points = [] } = result && result.session === session ? result : {};
  const ram = metrics?.memoryTotal ? metrics.memoryUsed / metrics.memoryTotal * 100 : null;
  const gib = (value: number) => Number((value / 1024 ** 3).toFixed(1));
  const ramDetail = metrics ? `${gib(metrics.memoryUsed)} / ${gib(metrics.memoryTotal)} GiB` : undefined;
  const disk = metrics?.diskTotal ? metrics.diskUsed / metrics.diskTotal * 100 : null;
  const percent = (value: number | null | undefined) => value == null ? "—" : `${Math.round(value)}%`;
  const compactRate = (value: number | null | undefined) => {
    if (value == null) return "—";
    const [number, unit] = bytes(value).split(" ");
    return (Number(number) >= 100 ? Math.round(Number(number)) : Number(number)) + unit[0];
  };
  const upload = metrics?.txRate;
  const download = metrics?.rxRate;
  const capacities = metrics?.diskTotal ? [
    { label: "已用", value: bytes(metrics.diskUsed) },
    { label: "可用", value: bytes(Math.max(0, metrics.diskTotal - metrics.diskUsed)) },
    { label: "总计", value: bytes(metrics.diskTotal) },
  ] : [];
  const diskDetail = capacities.length ? ["根分区", ...capacities.map(({ label, value }) => label + " " + value)].join("\n") : undefined;
  if (!expanded && !compact) return null;
  const summary = compact && <div className="monitor-dock">
    <div className="monitor-strip" aria-label="主机监控摘要">
      {session && !unsupported ? <>
      <MetricChip open={toggle} label="CPU 核心数" value={metrics?.cpuCores ? String(metrics.cpuCores) : "—"} tone="cores"
        detail={metrics?.cpuCores ? metrics.cpuCores + " 个 CPU 逻辑核心" : undefined} />
      <MetricChip open={toggle} label="上传" value={compactRate(upload)} tone="upload" detail={upload == null ? undefined : `上传 ${bytes(upload)}/s`} />
      <MetricChip open={toggle} label="下载" value={compactRate(download)} tone="download" detail={download == null ? undefined : `下载 ${bytes(download)}/s`} />
      <MetricChip open={toggle} label="CPU" value={percent(metrics?.cpu)} tone="cpu" level={metrics?.cpu}
        detail={metrics?.cpu == null ? undefined : `CPU 使用率 ${metrics.cpu.toFixed(1)}%`} />
      <MetricChip open={toggle} label="内存" value={percent(ram)} tone="memory" level={ram} detail={ramDetail && `内存用量 ${ramDetail}`} />
      <MetricChip open={toggle} label="磁盘" value={percent(disk)} tone="storage" level={disk} detail={diskDetail} />
      </> : <button type="button" className="monitor-offline text-action" onClick={toggle}>无遥测数据</button>}
    </div>
  </div>;
  return <>
    {summary && (compactTarget ? createPortal(summary, compactTarget) : summary)}
    {expanded && <div className="monitor-dock expanded"><aside className="inspector monitor-panel" id="host-monitor" aria-label={session ? "主机监控和工具" : "右侧工具"}>
      {session ? <section className="island telemetry">
        <header className="panel-header"><div className="panel-title"><Activity size={16} /><h2>主机监控</h2></div>
          <div className="panel-actions"><span className={metrics ? "live" : "quiet"}><i />{metrics ? "实时" : unsupported ? "不支持" : error ? "采样失败" : "采样中"}</span>
            <IconButton label="收起主机监控" onClick={toggle}><X size={16} /></IconButton>
          </div>
        </header>
        {unsupported ? <p className="dialog-content muted">该主机未提供 Linux 遥测数据。</p> : <div className="metrics">
          <div className="metric-pair"><Gauge label="CPU" value={metrics?.cpu} detail={metrics?.cpuCores ? metrics.cpuCores + " 核" : undefined} tint="var(--monitor-rx)" /><Gauge label="内存" value={ram} detail={ramDetail} tint="var(--monitor-tx)" /></div>
          <div className="network-panel">
            <div className="metric-line"><Network size={15} /><span>网络</span></div>
            <dl className="network-rates">
              <div><dt>下载</dt><dd className="mono">{download == null ? "—" : bytes(download) + "/s"}</dd></div>
              <div><dt>上传</dt><dd className="mono">{upload == null ? "—" : bytes(upload) + "/s"}</dd></div>
            </dl>
            <NetworkChart points={points} />
          </div>
          <div className="disk"><div className="metric-line"><HardDrive size={15} /><span>根分区</span><span className="mono">{disk != null ? `${Math.round(disk)}%` : "—"}</span></div>
            <progress aria-label="根分区用量" max={100} value={disk ?? 0} />
            {capacities.length > 0 && <dl className="disk-capacity">
              {capacities.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd className="mono">{value}</dd></div>)}
            </dl>}</div>
          {error && <p className="inline-error">{error}</p>}
        </div>}
      </section> : <header className="panel-header">
        <div className="panel-title"><h2>右侧工具</h2></div>
        <IconButton label="收起右侧工具" onClick={toggle}><X size={16} /></IconButton>
      </header>}
      {children}
    </aside></div>}
  </>;
}

const containerActions = [
  ["shell", "进入命令行"], ["logs", "查看日志"], ["inspect", "查看详情"], ["start", "启动"],
  ["stop", "停止"], ["restart", "重启"], ["remove", "删除容器"],
];
const imageActions = [["run", "配置并启动容器"], ["image-inspect", "查看详情"], ["image-history", "查看镜像历史"], ["image-remove", "删除镜像"]];

export function Docker({ session, host, compact, compactHeader, tools, openContainer, showOutput, showLogs, notify }: {
  session: string | null; host?: Host; compact?: boolean; compactHeader?: ReactNode; tools?: ReactNode;
  openContainer: (id: string, name: string) => void;
  showOutput: (title: string, content: string) => void;
  showLogs: (session: string, object: string, name: string) => void;
  notify: (text: string) => void;
}) {
  const [images, setImages] = useState(!compact);
  const [query, setQuery] = useState("");
  const [pullSession, setPullSession] = useState<string>();
  const [rowMenu, setRowMenu] = useState<{ key: string; x: number; y: number }>();
  const [pullError, setPullError] = useState("");
  const tabs = useRef<HTMLDivElement>(null);
  useSlidingIndicator(tabs, images);
  const [launch, setLaunch] = useState<LaunchTarget>();
  const [templates, setTemplates] = useState(readLaunchTemplates);
  function saveTemplate(value: LaunchForm) {
    if (!launch) return;
    const next = { ...readLaunchTemplates(), [launch.templateKey]: value };
    updateConfig({ "kavro-docker-launch": next });
    setTemplates(next);
  }
  const [busyItems, setBusyItems] = useState<Record<string, string>>({});
  const [pulling, setPulling] = useState(false);
  const [pruning, setPruning] = useState(false);
  const busyKey = (target: string, object: string) => target + ":" + object;
  const markBusy = (target: string, object: string, label?: string) => {
    const k = busyKey(target, object);
    setBusyItems((current) => {
      if (label) return { ...current, [k]: label };
      if (!(k in current)) return current;
      const next = { ...current };
      delete next[k];
      return next;
    });
  };
  const [confirmation, setConfirmation] = useState<{ session: string; key: string; label: string; name: string; id: string; running: boolean; refs?: string[] }>();
  const [force, setForce] = useState(false);
  const [volumes, setVolumes] = useState(false);
  const cacheKey = dockerListKey(host, session);
  const getLists = useCallback(() => readDockerLists(cacheKey), [cacheKey]);
  const listings = useSyncExternalStore(subscribeDockerLists, getLists);
  const listKey = images ? "images" : "containers";
  const data = listings[listKey];
  const pending = Boolean(session && (!data || data.pending || data.invalidated));
  const invalidated = data?.invalidated;
  const dockerMissing = data?.missing === true;
  const search = query.trim().toLowerCase();
  const items = (data?.items ?? []).filter((item) => !images || !search ||
    [item.Repository, item.Tag, item.ID, `${item.Repository ?? ""}:${item.Tag ?? ""}`]
      .some((part) => part?.toLowerCase().includes(search)));

  useEffect(() => {
    if (cacheKey && session) refreshDockerList(cacheKey, session, listKey);
  }, [cacheKey, session, listKey, invalidated]);

  function refresh(event: React.MouseEvent<HTMLButtonElement>) {
    if (!cacheKey || !session) return;
    refreshDockerList(cacheKey, session, listKey, true);
    const icon = event.currentTarget.querySelector("svg");
    if (icon && !matchMedia("(prefers-reduced-motion: reduce)").matches && !icon.getAnimations().length) {
      icon.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }],
        { duration: 480, easing: "cubic-bezier(.3, .15, .35, 1)" });
    }
  }

  function refreshAfterChange() {
    if (cacheKey) invalidateDockerLists(cacheKey);
  }

  async function execute(target: string, key: string, label: string, name: string, object: string, force = false, volumes = false) {
    const isPrune = key === "prune";
    if (isPrune) setPruning(true);
    else if (object) markBusy(target, object, label);
    if (["start", "stop", "restart", "remove", "image-remove"].includes(key)) {
      notify("正在" + label + "「" + name + "」…");
    }
    try {
      const output = await request<string>("docker_action", { id: target, action: key, object, force, volumes });
      if (["inspect", "image-inspect", "image-history"].includes(key) && output.trim()) {
        showOutput(label + " · " + name, output);
      } else notify(label + "完成");
      if (!["inspect", "image-inspect", "image-history"].includes(key)) refreshAfterChange();
    } catch (error) {
      showOutput(label + "失败", message(error));
    } finally {
      if (isPrune) setPruning(false);
      else if (object) markBusy(target, object);
    }
  }
  async function action(key: string, label: string, item?: DockerItem) {
    if (!session) return;
    const object = item?.ID ?? "";
    const itemBusy = Boolean(object && busyItems[busyKey(session, object)]);
    if (key === "prune" && pruning) return;
    if (itemBusy && !["logs", "inspect", "image-inspect", "image-history"].includes(key)) return;
    const name = item?.Names || (item?.Repository ? item.Repository + ":" + (item.Tag ?? "<none>") : item?.ID) || "悬空镜像";
    if (key === "run" && item) {
      setLaunch({ session, id: item.ID, label: item.Repository && item.Repository !== "<none>" ? name : item.ID, templateKey: item.Repository && item.Repository !== "<none>" ? name : item.ID });
      return;
    }
    if (key === "shell" && item) { openContainer(item.ID, name); return; }
    if (key === "logs" && item) { showLogs(session, item.ID, name); return; }
    if (!["remove", "image-remove", "prune", "stop", "restart"].includes(key)) {
      await execute(session, key, label, name, object);
      return;
    }
    const pending = { session, key, label, name, id: object, running: item?.State === "running" };
    setForce(false);
    setVolumes(false);
    if (key !== "image-remove") {
      setConfirmation(pending);
      return;
    }
    markBusy(session, object, "检查引用");
    try {
      const refs = await request<string[]>("docker_image_users", { id: session, object });
      setConfirmation({ ...pending, refs });
    } catch (error) {
      showOutput("无法检查镜像引用", message(error));
    } finally {
      markBusy(session, object);
    }
  }
  async function pull(reference: string, target: string) {
    if (pulling || !reference.trim()) return;
    setPulling(true);
    setPullError("");
    try {
      await request("docker_pull", { id: target, reference });
      refreshAfterChange();
      setPullSession(undefined);
      notify("镜像已拉取");
    } catch (error) {
      setPullError(message(error));
    } finally {
      setPulling(false);
    }
  }
  function openPull() {
    if (!session || pulling) return;
    setPullError("");
    setPullSession(session);
  }

  const selected = confirmation?.session === session ? confirmation : undefined;
  const destructive = selected && ["remove", "image-remove", "prune"].includes(selected.key);
  const canForce = selected && ["remove", "image-remove"].includes(selected.key);
  const requiresForce = selected && ((selected.refs?.length ?? 0) > 0 || (selected.key === "remove" && selected.running));
  return <section className={compact ? "island docker compact" : "island docker"}>
    <header className="docker-tabs docker-toolbar">
      {compact ? compactHeader : <div className="docker-view-tabs sliding-control" ref={tabs} aria-label="Docker 视图">
        <button className={images ? "selected" : ""} aria-pressed={images} onClick={() => setImages(true)}><Layers size={16} />镜像
          {listings.images?.items && !listings.images.error && <span className="tab-count">{listings.images.items.length}</span>}</button>
        <button className={!images ? "selected" : ""} aria-pressed={!images} onClick={() => setImages(false)}><DockerIcon />容器
          {listings.containers?.items && !listings.containers.error && <span className="tab-count">{listings.containers.items.length}</span>}</button>
      </div>}
      <div className="panel-actions">
        {tools}
        {images && <label className="docker-search"><Search size={15} />
          <input aria-label="搜索镜像" placeholder="搜索镜像" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>}
        {images && session && <>
          <button type="button" className="pill primary" disabled={pulling || dockerMissing} onClick={openPull}>拉取镜像</button>
          <button type="button" className="pill docker-glass-action" disabled={pruning || dockerMissing} onClick={() => void action("prune", "清理悬空镜像")}>{pruning ? "清理中…" : "清理悬空镜像"}</button>
        </>}
        <button type="button" className="icon docker-refresh docker-glass-action" aria-label="刷新 Docker 列表" title="刷新 Docker 列表"
          aria-busy={pending} disabled={!session} onClick={refresh}>
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
    <div className="docker-body">
      {session && data?.items?.length && data.error && !dockerMissing ? <p className="docker-error" role="status">{data.error}</p> : null}
      {session && pending && !data?.items?.length && !dockerMissing ? <RowSkeleton label="正在读取 Docker 列表" />
        : !session || dockerMissing || !items.length ? <div className={"inline-empty" + (!session ? " docker-connect-empty" : "")}>
        {session ? <DockerIcon size={22} /> : <Server size={22} />}
        <span>{!session ? "连接 SSH 主机后自动探测 Docker" : pending && !data?.items ? "正在读取 Docker…" : dockerMissing ? "此主机未找到 Docker" : data?.error ? "无法读取 Docker" : search && images ? "没有匹配的镜像" : images ? "此主机暂无镜像" : "此主机暂无容器"}</span>
        {dockerMissing && <small className="muted">请确认 Docker 已安装，并可在当前 SSH 账户中运行。</small>}
        {data?.error && session && !dockerMissing && <span className="docker-error">{data.error}</span>}
        {session && !dockerMissing && !data?.error && (search && images
          ? <button type="button" className="pill" onClick={() => setQuery("")}>清空搜索</button>
          : <button type="button" className="pill primary" disabled={images && pulling} onClick={images ? openPull : () => {
            if (compact && cacheKey) refreshDockerList(cacheKey, session, listKey, true);
            else setImages(true);
          }}>{images ? "拉取镜像" : compact ? "刷新容器" : "查看镜像"}</button>)}
      </div> : <div className={images ? "docker-image-list" : undefined}>
      {images && <div className="docker-image-columns muted">
        <span>镜像 / 标签</span><span>状态</span><span>镜像 ID</span><span>大小</span><span>创建时间</span><span>操作</span>
      </div>}
      {items.map((item) => {
        const name = item.Names ?? `${item.Repository ?? "<none>"}:${item.Tag ?? "<none>"}`;
        const rowKey = item.ID + name;
        const itemBusyLabel = session ? busyItems[busyKey(session, item.ID)] : undefined;
        const itemBusy = Boolean(itemBusyLabel);
        return <div className={"docker-row" + (images ? " docker-image-row" : !compact ? " container-details-row" : "")}
          key={rowKey} onContextMenu={(event) => {
            event.preventDefault();
            setRowMenu({ key: rowKey, x: event.clientX, y: event.clientY });
          }} onDoubleClick={() => { if (!images && item.State === "running") openContainer(item.ID, name); }}>
          {images ? <>
            <div className="docker-image-name" title={name}><Layers size={15} aria-hidden="true" />
              <strong>{!item.Repository || item.Repository === "<none>" ? "悬空镜像" : item.Repository}</strong>
              {item.Tag && item.Tag !== "<none>" && <span className="mono docker-tag">{item.Tag}</span>}
              {(templates[name] || templates[item.ID]) && <small className="template-badge">预设</small>}
            </div>
            <span className="docker-image-state"><i className={item.Used ? "status-dot connected" : "status-dot"} />
              {item.Used === undefined ? "未知" : item.Used ? "使用中" : "闲置"}</span>
            <button type="button" className="text-action mono docker-image-id" title={item.ID + " · 点击复制"}
              onClick={() => void writeText(item.ID).then(() => notify("镜像 ID 已复制")).catch((error) => notify(message(error)))}>
              {item.ID.replace(/^sha256:/, "").slice(0, 12)}<Copy size={13} aria-hidden="true" />
            </button>
            <span className="mono">{item.Size ?? "—"}</span>
            <time className="mono" title={item.CreatedAt}>{item.CreatedAt?.slice(0, 16) ?? "—"}</time>
          </> : <>
            <span className={item.State === "running" ? "docker-symbol running" : "docker-symbol"}><DockerIcon /></span>
            <div className="docker-name"><strong title={name}>{name}</strong><span className="muted mono">{itemBusyLabel ? `正在${itemBusyLabel}…` : (item.Status || item.ID.slice(0, 12))}</span></div>
          </>}
          {!compact && !images && <div className="container-details">
            {item.Image && <span className="mono" title={item.Image}>{item.Image}</span>}
            {item.Ports && <div className="container-ports" aria-label="端口映射">
              {item.Ports.split(/,\s*/).map((port, index) => <span className="mono" key={port + index} title={port}>{port}</span>)}
            </div>}
          </div>}
          <div className="docker-row-actions">
          {images && <>
            <IconButton label={"运行容器 · " + name} disabled={itemBusy} onClick={() => void action("run", "运行容器", item)}><Play size={14} /></IconButton>
            <IconButton label={"删除镜像 · " + name} disabled={itemBusy} onClick={() => void action("image-remove", "删除镜像", item)}><Trash2 size={14} /></IconButton>
          </>}
          <ActionMenu label={name + " 操作"}
            context={rowMenu?.key === rowKey ? rowMenu : undefined} onDismiss={() => setRowMenu(undefined)}
            items={(images ? imageActions : containerActions).map(([key, label]) => ({
              label, separated: ["inspect", "image-inspect", "start", "image-remove", "remove"].includes(key), danger: key.endsWith("remove"),
              disabled: (itemBusy && !["logs", "inspect", "image-inspect", "image-history"].includes(key))
                || ((key === "shell" || key === "stop" || key === "restart") && item.State !== "running")
                || (key === "start" && item.State === "running"),
              action: () => void action(key, label, item),
            }))} />
          </div>
        </div>;
      })}
      </div>}
    </div>
    {pullSession && pullSession === session && <Modal title="拉取镜像" dismiss={() => { if (!pulling) setPullSession(undefined); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        void pull(String(new FormData(event.currentTarget).get("reference") ?? ""), pullSession);
      }}>
        <div className="dialog-content">
          <label className="file-name-input">镜像引用<input name="reference" className="mono" required maxLength={512} autoComplete="off"
            placeholder="mysql:8.4" disabled={pulling} data-modal-focus /></label>
          {pullError && <p className="inline-error" role="alert">{pullError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="pill" disabled={pulling} onClick={() => setPullSession(undefined)}>取消</button>
          <button type="submit" className="pill primary" disabled={pulling}>{pulling ? "正在拉取…" : "拉取镜像"}</button>
        </footer>
      </form>
    </Modal>}
    {launch && launch.session === session && <DockerRun target={launch} template={templates[launch.templateKey]}
      saveTemplate={saveTemplate} close={() => setLaunch(undefined)} launched={() => {
        setLaunch(undefined);
        refreshAfterChange();
        notify("容器已启动");
      }} />}
    {selected && <Modal title={selected.label} dismiss={() => setConfirmation(undefined)}>
      <div className="dialog-content">
        <p>{selected.label}「{selected.name}」？</p>
        {Boolean(selected.refs?.length) && <div className="warning-box" role="status">
          <strong>以下容器引用了该镜像</strong><p className="mono">{selected.refs?.join("、")}</p>
          <p>停止的容器也会计入引用。</p>
        </div>}
        {selected.key === "remove" && selected.running && <div className="warning-box" role="alert">容器正在运行。强制删除会停止容器。</div>}
        {canForce && <label className="checkbox"><input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />强制删除</label>}
        {selected.key === "remove" && <label className="checkbox"><input type="checkbox" checked={volumes} onChange={(event) => setVolumes(event.target.checked)} />同时删除关联的匿名卷</label>}
      </div>
      <footer className="dialog-actions">
        <button className="pill" onClick={() => setConfirmation(undefined)}>取消</button>
        <button className={destructive ? "pill danger" : "pill primary"} disabled={Boolean(requiresForce) && !force}
          onClick={() => {
            setConfirmation(undefined);
            void execute(selected.session, selected.key, selected.label, selected.name, selected.id, force, volumes);
          }}>{selected.label}</button>
      </footer>
    </Modal>}
  </section>;
}

const logColors: Record<number, string> = {
  30: "#9ca9bd", 31: "#f87171", 32: "#67d795", 33: "#fbbf24", 34: "#60a5fa", 35: "#c084fc", 36: "#5eead4", 37: "#e5e9f0",
  90: "#9ca9bd", 91: "#fca5a5", 92: "#86efac", 93: "#fde68a", 94: "#93c5fd", 95: "#d8b4fe", 96: "#99f6e4", 97: "#fff",
};

export function LogViewer({ content }: { content: string }) {
  if (!content.trim()) return <p className="inline-empty">该容器暂无日志</p>;
  const esc = String.fromCharCode(27);
  const sequences = new RegExp(esc + "\\[([0-9;]*)m", "g");
  let color: string | undefined;
  const clean = content.replace(new RegExp(esc + "\\][^\\x07\\x1b]*(?:\\x07|" + esc + "\\\\)", "g"), "");
  return <pre className="log-content" tabIndex={0} aria-label="容器日志">{clean.trimEnd().split("\n").map((line, index) => {
    let start = 0;
    const spans = [];
    if (!color && !line.includes(esc + "[")) {
      const tokens = /\b(error|fatal|panic|critical|warn|warning|info|notice|debug|trace)\b(?=\s*(?:[:|]|\s))|(?<="\s)\b[1-5]\d{2}\b/gi;
      for (const match of line.matchAll(tokens)) {
        spans.push(line.slice(start, match.index));
        const value = match[0];
        const tone = /^(?:[5]|error|fatal|panic|critical)/i.test(value) ? "error"
          : /^(?:[4]|warn)/i.test(value) ? "warn" : /^[123]/.test(value) ? "success" : "info";
        spans.push(<span className={"log-token " + tone} key={match.index}>{value}</span>);
        start = match.index + value.length;
      }
      return <span key={index}>{spans}{line.slice(start)}{"\n"}</span>;
    }
    for (const match of line.matchAll(sequences)) {
      spans.push(<span key={start} style={{ color }}>{line.slice(start, match.index)}</span>);
      for (const value of (match[1] || "0").split(";").map(Number)) {
        if (value === 0 || value === 39) color = undefined;
        else if (logColors[value]) color = `var(--ansi-${value}, ${logColors[value]})`;
      }
      start = match.index + match[0].length;
    }
    spans.push(<span key={start} style={{ color }}>{line.slice(start)}</span>);
    return <span key={index} className="log-line">{spans}{"\n"}</span>;
  })}</pre>;
}
