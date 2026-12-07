
import { useEffect, useState } from "react";
import { Activity, Box, Cpu, HardDrive, Layers, MemoryStick, Network, RefreshCw, Server } from "lucide-react";
import { bytes, message, request } from "./data";
import { ActionMenu, Modal } from "./ui";

type Metrics = {
  cpu: number | null; rxRate: number | null; txRate: number | null;
  memoryUsed: number; memoryTotal: number; diskUsed: number; diskTotal: number;
};

export function Telemetry({ session }: { session: string | null }) {
  const [result, setResult] = useState<{ session: string; metrics?: Metrics; error?: string }>();
  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function sample() {
      if (!session) return;
      try {
        const metrics = await request<Metrics>("host_metrics", { id: session });
        if (active) setResult({ session, metrics });
      } catch (error) {
        if (active) setResult({ session, error: message(error) });
      }
      if (active) timer = setTimeout(sample, 3000);
    }
    void sample();
    return () => { active = false; clearTimeout(timer); };
  }, [session]);
  const { metrics, error } = result && result.session === session ? result : {};
  const ram = metrics?.memoryTotal ? metrics.memoryUsed / metrics.memoryTotal * 100 : null;
  const disk = metrics?.diskTotal ? metrics.diskUsed / metrics.diskTotal * 100 : null;
  return <section className="island telemetry">
    <header className="panel-header"><div className="panel-title"><Activity size={16} /><h2>主机监控</h2></div><span className={metrics ? "live" : "quiet"}><i />{metrics ? "实时" : "离线"}</span></header>
    <div className="metrics">
      <div className="metric-pair">
        {[{ label: "CPU", icon: Cpu, value: metrics?.cpu }, { label: "内存", icon: MemoryStick, value: ram }].map(({ label, icon: Icon, value }) =>
          <div className="metric" key={label}><span><Icon size={14} />{label}</span><div className="gauge" style={{ "--fill": `${Math.min(100, value ?? 0)}%` } as React.CSSProperties}><strong>{value == null ? "—" : Math.round(value) + "%"}</strong></div></div>
        )}
      </div>
      <div className="metric-line"><Network size={15} /><span>网络</span><span className="mono" title="接收 / 发送">{metrics?.rxRate != null ? `${bytes(metrics.rxRate)}/s ↓ ${bytes(metrics.txRate ?? 0)}/s ↑` : "—"}</span></div>
      <div className="disk">
        <div className="metric-line"><HardDrive size={15} /><span>根分区</span><span className="mono">{disk != null ? `${Math.round(disk)}%` : "—"}</span></div>
        <progress aria-label="根分区用量" max={100} value={disk ?? 0} />
      </div>
      {error && <p className="inline-error">{error}</p>}
      {!session && <p className="muted metric-note">连接 Linux 主机后显示实时指标</p>}
    </div>
  </section>;
}

type DockerItem = { ID: string; Names?: string; Image?: string; State?: string; Status?: string; Repository?: string; Tag?: string; Size?: string };
const containerActions = [
  ["shell", "进入命令行"], ["logs", "查看最近日志"], ["inspect", "查看详情"], ["start", "启动"],
  ["stop", "停止"], ["restart", "重启"], ["remove", "删除容器"],
];
const imageActions = [["image-inspect", "查看详情"], ["image-history", "查看镜像历史"], ["image-remove", "删除镜像"]];

export function Docker({ session, compact, openContainer, showOutput, notify }: {
  session: string | null; compact?: boolean;
  openContainer: (id: string, name: string) => void;
  showOutput: (title: string, content: string) => void;
  notify: (text: string) => void;
}) {
  const [images, setImages] = useState(false);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ session: string; images: boolean; items: DockerItem[]; error?: string }>();
  const [pending, setPending] = useState(false);
  const [acting, setActing] = useState(false);
  const [confirmation, setConfirmation] = useState<{ session: string; key: string; label: string; name: string; id: string; running: boolean; refs?: string[] }>();
  const [force, setForce] = useState(false);
  const [volumes, setVolumes] = useState(false);
  useEffect(() => {
    if (!session) return;
    let current = true;
    setPending(true);
    void request<DockerItem[]>("docker_list", { id: session, images }).then((items) => {
      if (current) setSnapshot({ session, images, items });
    }).catch((error) => {
      if (current) setSnapshot({ session, images, items: [], error: message(error) });
    }).finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [session, images, revision]);
  const data = snapshot?.session === session && snapshot?.images === images ? snapshot : undefined;
  async function execute(target: string, key: string, label: string, name: string, object: string, force = false, volumes = false) {
    setActing(true);
    try {
      const output = await request<string>("docker_action", { id: target, action: key, object, force, volumes });
      if (["logs", "inspect", "image-inspect", "image-history", "prune"].includes(key) && output.trim()) {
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
    if (key === "shell" && item) { openContainer(item.ID, name); return; }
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
    <header className="panel-header"><div className="panel-title"><Box size={16} /><h2>{compact ? "当前容器" : "当前主机 Docker"}</h2></div>
      <div className="panel-actions">
        {images && session && <button className="pill" disabled={acting} onClick={() => void action("prune", "清理悬空镜像")}>清理悬空镜像</button>}
        <button className="icon" aria-label="刷新 Docker 列表" title="刷新 Docker 列表" disabled={!session} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} className={pending && session ? "spin" : ""} /></button>
      </div>
    </header>
    {!compact && <div className="docker-tabs">
      <button className={!images ? "selected" : ""} onClick={() => setImages(false)}><Box size={16} />容器</button>
      <button className={images ? "selected" : ""} onClick={() => setImages(true)}><Layers size={16} />镜像</button>
    </div>}
    <div className="docker-body">
      {!session || !data?.items.length ? <div className="inline-empty">
        {session ? <Box size={22} /> : <Server size={22} />}
        <span>{!session ? "连接 SSH 主机后自动探测 Docker" : pending ? "正在读取 Docker…" : data?.error ? "无法读取 Docker" : images ? "此主机暂无镜像" : "此主机暂无容器"}</span>
        {data?.error && session && <span className="docker-error">{data.error}</span>}
      </div> : data.items.map((item) => {
        const name = item.Names ?? `${item.Repository ?? "<none>"}:${item.Tag ?? "<none>"}`;
        return <div className="docker-row" key={item.ID + name} onDoubleClick={() => { if (compact && item.State === "running") openContainer(item.ID, name); }}>
          <span className={item.State === "running" ? "docker-symbol running" : "docker-symbol"}>{images ? <Layers size={16} /> : <Box size={16} />}</span>
          <div className="docker-name"><strong title={name}>{name}</strong><span className="muted mono">{item.Status || item.Size || item.ID.slice(0, 12)}</span></div>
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
