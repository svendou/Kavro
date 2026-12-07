import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Activity, HardDrive, Layers, Network, Pin, RefreshCw, Server, X } from "lucide-react";
import { bytes, message, request } from "./data";
import { updateConfig } from "./settings";
import { ActionMenu, DockerIcon, IconButton, Modal } from "./ui";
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
    <path d="M0 49 H234 M0 25 H234" stroke="var(--edge)" vectorEffect="non-scaling-stroke" />
    {points.length > 1 && ([[curve("rx"), rxGradient, "var(--monitor-rx)"], [curve("tx"), txGradient, "var(--monitor-tx)"]] as const).map(([path, gradient, color]) =>
      <g key={gradient}><path d={path + ` L234 ${height} H${234 - (points.length - 1) * 10} Z`} fill={`url(#${gradient})`} />
        <path d={path} fill="none" stroke={color} vectorEffect="non-scaling-stroke" strokeWidth="1.5" /></g>)}
  </svg>;
}

function MetricChip({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone: string }) {
  const tooltip = useId();
  return <div className={`metric-chip ${tone}`} tabIndex={0} aria-describedby={tooltip}>
    <span>{label}</span><strong className="mono">{value}</strong>
    <span id={tooltip} className="metric-tooltip" role="tooltip">{detail ?? "暂无监控数据"}</span>
  </div>;
}

export function Telemetry({ session, expanded, pinned, toggle, togglePinned, children }: {
  session: string | null; expanded: boolean; pinned: boolean; toggle: () => void; togglePinned: () => void; children: ReactNode;
}) {
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded || pinned) return;
    function dismiss(event: KeyboardEvent | PointerEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape" || event.defaultPrevented) return;
      } else {
        const target = event.target;
        if (!(target instanceof Element) || dock.current?.contains(target) || target.closest(".action-menu")) return;
      }
      toggle();
    }
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [expanded, pinned, toggle]);
  const [result, setResult] = useState<{ session: string; metrics?: Metrics; points: NetworkPoint[]; unsupported?: boolean; error?: string }>();
  useEffect(() => {
    if (!session) return;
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
      wait = 3000;
    }
    void sample();
    return () => { active = false; clearTimeout(timer); };
  }, [session]);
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
  const diskDetail = metrics?.diskTotal ? `根分区\n已用 ${bytes(metrics.diskUsed)}\n可用 ${bytes(Math.max(0, metrics.diskTotal - metrics.diskUsed))}\n总计 ${bytes(metrics.diskTotal)}` : undefined;
  return <div ref={dock} className={"monitor-dock" + (expanded ? (pinned ? " pinned" : " floating") : "")}>
    {!expanded && <div className="monitor-strip" aria-label="主机监控摘要">
      <button type="button" className="icon" aria-expanded={false}
        aria-label="主机监控" title="展开主机监控" onClick={toggle}>
        <Activity size={17} />
      </button>
      {session && !unsupported ? <>
      <MetricChip label="核心" value={metrics?.cpuCores ? String(metrics.cpuCores) : "—"} tone="cores"
        detail={metrics?.cpuCores ? `CPU 逻辑核心 ${metrics.cpuCores} 核` : undefined} />
      <MetricChip label="上传" value={compactRate(upload)} tone="upload" detail={upload == null ? undefined : `上传 ${bytes(upload)}/s`} />
      <MetricChip label="下载" value={compactRate(download)} tone="download" detail={download == null ? undefined : `下载 ${bytes(download)}/s`} />
      <MetricChip label="CPU" value={percent(metrics?.cpu)} tone="cpu"
        detail={metrics?.cpu == null ? undefined : `CPU 使用率 ${metrics.cpu.toFixed(1)}%`} />
      <MetricChip label="内存" value={percent(ram)} tone="memory" detail={ramDetail && `内存用量 ${ramDetail}`} />
      <MetricChip label="磁盘" value={percent(disk)} tone="storage" detail={diskDetail} />
      </> : <span className="monitor-offline">{session ? "无遥测数据" : "未连接"}</span>}
    </div>}
    {expanded && <aside className="inspector monitor-panel" id="host-monitor" aria-label="主机监控和工具">
      <section className="island telemetry">
        <header className="panel-header"><div className="panel-title"><Activity size={16} /><h2>主机监控</h2></div>
          <div className="panel-actions"><span className={metrics ? "live" : "quiet"}><i />{metrics ? "实时" : unsupported ? "不支持" : session && !error ? "采样中" : session ? "采样失败" : "离线"}</span>
            <IconButton label={pinned ? "切换为浮动面板" : "固定停靠"} active={pinned} onClick={togglePinned}><Pin size={14} /></IconButton>
            <IconButton label="收起主机监控" onClick={toggle}><X size={16} /></IconButton>
          </div>
        </header>
        {unsupported ? <p className="dialog-content muted">该主机未提供 Linux 遥测数据。</p> : <div className="metrics">
          <div className="metric-pair"><Gauge label="CPU" value={metrics?.cpu} detail={metrics?.cpuCores ? metrics.cpuCores + " 核" : undefined} tint="var(--monitor-rx)" /><Gauge label="内存" value={ram} detail={ramDetail} tint="var(--monitor-tx)" /></div>
          <div className="network-panel">
            <div className="metric-line"><Network size={15} /><span>网络</span><span className="mono" title="接收 / 发送">{metrics?.rxRate != null ? `${bytes(metrics.rxRate)}/s ↓ ${bytes(metrics.txRate ?? 0)}/s ↑` : "—"}</span></div>
            <NetworkChart points={points} />
          </div>
          <div className="disk"><div className="metric-line"><HardDrive size={15} /><span>根分区</span><span className="mono">{disk != null ? `${Math.round(disk)}%` : "—"}</span></div>
            <progress aria-label="根分区用量" max={100} value={disk ?? 0} />
            {diskDetail && <div className="disk-capacity mono">{diskDetail.split("\n").slice(1).join(" / ")}</div>}</div>
          {error && <p className="inline-error">{error}</p>}
          {!session && <p className="muted metric-note">连接 Linux 主机后显示实时指标</p>}
        </div>}
      </section>
      {children}
    </aside>}
  </div>;
}

type DockerItem = { ID: string; Names?: string; Image?: string; Ports?: string; State?: string; Status?: string; Repository?: string; Tag?: string; Size?: string };
const containerActions = [
  ["shell", "进入命令行"], ["logs", "查看日志"], ["inspect", "查看详情"], ["start", "启动"],
  ["stop", "停止"], ["restart", "重启"], ["remove", "删除容器"],
];
const imageActions = [["run", "配置并启动容器"], ["image-inspect", "查看详情"], ["image-history", "查看镜像历史"], ["image-remove", "删除镜像"]];

export function Docker({ session, compact, compactHeader, tools, openContainer, showOutput, showLogs, notify }: {
  session: string | null; compact?: boolean; compactHeader?: ReactNode; tools?: ReactNode;
  openContainer: (id: string, name: string) => void;
  showOutput: (title: string, content: string) => void;
  showLogs: (session: string, object: string, name: string) => void;
  notify: (text: string) => void;
}) {
  const [images, setImages] = useState(!compact);
  const [launch, setLaunch] = useState<LaunchTarget>();
  const [templates, setTemplates] = useState(readLaunchTemplates);
  function saveTemplate(value: LaunchForm) {
    if (!launch) return;
    const next = { ...readLaunchTemplates(), [launch.templateKey]: value };
    updateConfig({ "kavro-docker-launch": next });
    setTemplates(next);
  }
  const [revision, setRevision] = useState(0);
  type Listing = { items: DockerItem[]; error?: string };
  const [snapshot, setSnapshot] = useState<{ session: string; revision: number; containers?: Listing; images?: Listing }>();
  const [acting, setActing] = useState(false);
  const [confirmation, setConfirmation] = useState<{ session: string; key: string; label: string; name: string; id: string; running: boolean; refs?: string[] }>();
  const [force, setForce] = useState(false);
  const [volumes, setVolumes] = useState(false);
  useEffect(() => {
    if (!session) return;
    let current = true;
    const previous = { session, revision };
    async function list(images: boolean) {
      let listing: Listing;
      try {
        listing = { items: await request<DockerItem[]>("docker_list", { id: session, images }) };
      } catch (error) {
        listing = { items: [], error: message(error) };
      }
      if (current) setSnapshot((prior) => ({
        ...(prior?.session === session ? prior : previous), ...previous, [images ? "images" : "containers"]: listing,
      }));
    }
    void list(false);
    if (!compact) void list(true);
    return () => { current = false; };
  }, [session, compact, revision]);
  const listings = snapshot?.session === session ? snapshot : undefined;
  const data = images ? listings?.images : listings?.containers;
  const pending = Boolean(session && (!data || listings?.revision !== revision));
  async function execute(target: string, key: string, label: string, name: string, object: string, force = false, volumes = false) {
    setActing(true);
    try {
      const output = await request<string>("docker_action", { id: target, action: key, object, force, volumes });
      if (["inspect", "image-inspect", "image-history", "prune"].includes(key) && output.trim()) {
        showOutput(label + " · " + name, output);
      } else notify(label + "完成");
      setRevision((value) => value + 1);
    } catch (error) {
      showOutput(label + "失败", message(error));
    } finally {
      setActing(false);
    }
  }
  async function action(key: string, label: string, item?: DockerItem) {
    if (!session || acting) return;
    const name = item?.Names || (item?.Repository ? item.Repository + ":" + (item.Tag ?? "<none>") : item?.ID) || "悬空镜像";
    if (key === "run" && item) {
      setLaunch({ session, id: item.ID, label: item.Repository && item.Repository !== "<none>" ? name : item.ID, templateKey: item.Repository && item.Repository !== "<none>" ? name : item.ID });
      return;
    }
    if (key === "shell" && item) { openContainer(item.ID, name); return; }
    if (key === "logs" && item) { showLogs(session, item.ID, name); return; }
    const object = item?.ID ?? "";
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
    setActing(true);
    try {
      const refs = await request<string[]>("docker_image_users", { id: session, object });
      setConfirmation({ ...pending, refs });
    } catch (error) {
      showOutput("无法检查镜像引用", message(error));
    } finally {
      setActing(false);
    }
  }
  const selected = confirmation?.session === session ? confirmation : undefined;
  const destructive = selected && ["remove", "image-remove", "prune"].includes(selected.key);
  const canForce = selected && ["remove", "image-remove"].includes(selected.key);
  const requiresForce = selected && ((selected.refs?.length ?? 0) > 0 || (selected.key === "remove" && selected.running));
  return <section className={compact ? "island docker compact" : "island docker"}>
    <header className="docker-tabs docker-toolbar">
      {compact ? compactHeader : <>
        <button className={images ? "selected" : ""} aria-pressed={images} onClick={() => setImages(true)}><Layers size={16} />镜像
          {listings?.images && !listings.images.error && <span className="tab-count">{listings.images.items.length}</span>}</button>
        <button className={!images ? "selected" : ""} aria-pressed={!images} onClick={() => setImages(false)}><DockerIcon />容器
          {listings?.containers && !listings.containers.error && <span className="tab-count">{listings.containers.items.length}</span>}</button>
      </>}
      <div className="panel-actions">
        {tools}
        {images && session && <button className="pill" disabled={acting} onClick={() => void action("prune", "清理悬空镜像")}>清理悬空镜像</button>}
        <button className="icon" aria-label="刷新 Docker 列表" title="刷新 Docker 列表" disabled={!session} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} className={pending && session ? "spin" : ""} /></button>
      </div>
    </header>
    <div className="docker-body">
      {!session || !data?.items.length ? <div className="inline-empty">
        {session ? <DockerIcon size={22} /> : <Server size={22} />}
        <span>{!session ? "连接 SSH 主机后自动探测 Docker" : pending ? "正在读取 Docker…" : data?.error ? "无法读取 Docker" : images ? "此主机暂无镜像" : "此主机暂无容器"}</span>
        {data?.error && session && <span className="docker-error">{data.error}</span>}
      </div> : data.items.map((item) => {
        const name = item.Names ?? `${item.Repository ?? "<none>"}:${item.Tag ?? "<none>"}`;
        return <div className={"docker-row" + (!compact && !images ? " container-details-row" : "")} key={item.ID + name} onDoubleClick={() => { if (!images && item.State === "running") openContainer(item.ID, name); }}>
          <span className={item.State === "running" ? "docker-symbol running" : "docker-symbol"}>{images ? <Layers size={16} /> : <DockerIcon />}</span>
          <div className="docker-name"><strong title={name}>{name}{images && (templates[name] || templates[item.ID]) && <small className="template-badge">预设</small>}</strong><span className="muted mono">{item.Status || item.Size || item.ID.slice(0, 12)}</span></div>
          {!compact && !images && <div className="container-details">
            {item.Image && <span className="mono" title={item.Image}>{item.Image}</span>}
            {item.Ports && <div className="container-ports" aria-label="端口映射">
              {item.Ports.split(/,\s*/).map((port, index) => <span className="mono" key={port + index} title={port}>{port}</span>)}
            </div>}
          </div>}
          <ActionMenu label={name + " 操作"} disabled={acting}
            items={(images ? imageActions : containerActions).map(([key, label]) => ({
              label, danger: key.endsWith("remove"),
              disabled: (key === "shell" || key === "stop" || key === "restart") && item.State !== "running"
                || key === "start" && item.State === "running",
              action: () => void action(key, label, item),
            }))} />
        </div>;
      })}
    </div>
    {launch && launch.session === session && <DockerRun target={launch} template={templates[launch.templateKey]}
      saveTemplate={saveTemplate} close={() => setLaunch(undefined)} launched={() => {
        setLaunch(undefined);
        setRevision((value) => value + 1);
        notify("容器已启动");
      }} />}
    {selected && <Modal title={selected.label} dismiss={() => setConfirmation(undefined)}>
      <div className="dialog-content">
        <p>{selected.label}「{selected.name}」？</p>
        {Boolean(selected.refs?.length) && <div className="warning-box" role="status">
          <strong>以下容器引用了该镜像</strong><p className="mono">{selected.refs?.join("、")}</p>
          <p>停止的容器也会计入引用。</p>
        </div>}
        {selected.key === "remove" && selected.running && <div className="warning-box">容器正在运行。强制删除会停止容器。</div>}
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
