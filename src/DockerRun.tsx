import { useEffect, useState } from "react";
import { message, request } from "./data";
import { Modal } from "./ui";

export type LaunchForm = { name: string; restart: string; ports: string; mounts: string; args: string; entrypoint?: string };
export type LaunchTarget = { session: string; id: string; label: string; templateKey: string };
const defaults: LaunchForm = { name: "", restart: "no", ports: "", mounts: "", args: "" };
const fields = [
  ["ports", "端口映射", "8080:80"], ["mounts", "卷挂载", "/srv/app:/app:ro"],
  ["env", "环境变量", "APP_MODE=production"], ["args", "启动参数", "--port 8080 --workers 4"],
] as const;

export function readLaunchTemplates(): Record<string, LaunchForm> {
  try { return JSON.parse(localStorage.getItem("kavro-docker-launch") ?? "{}") ?? {}; }
  catch { return {}; }
}

export function DockerRun({ target, template, saveTemplate, close, launched }: {
  target: LaunchTarget; template?: LaunchForm; saveTemplate: (value: LaunchForm) => void; close: () => void; launched: () => void;
}) {
  const [form, setForm] = useState({ ...(template ?? defaults), env: "" });
  const [remember, setRemember] = useState(Boolean(template));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [imageDefaults, setImageDefaults] = useState<{ Config?: { Cmd?: string[]; Entrypoint?: string[]; ExposedPorts?: Record<string, unknown> } }>();
  useEffect(() => {
    let current = true;
    void request<string>("docker_action", { id: target.session, action: "image-inspect", object: target.id, force: false, volumes: false })
      .then((value) => { if (current) setImageDefaults(JSON.parse(value)[0]); }).catch(() => undefined);
    return () => { current = false; };
  }, [target]);
  const values = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const { env, ports, mounts, args, name, restart, entrypoint = "" } = form;
  const option = { name: name.trim(), restart, ports: values(ports), mounts: values(mounts), env: values(env), args, entrypoint: entrypoint.trim() };
  const q = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const preview = [
    "docker run -d", q("--restart=" + restart), ...(option.name ? [q("--name=" + option.name)] : []),
    ...option.ports.map((value) => q("--publish=" + value)),
    ...option.mounts.map((value) => q("--volume=" + value)),
    ...option.env.map((value) => q("--env=" + value)),
    ...(option.entrypoint ? [q("--entrypoint=" + option.entrypoint)] : []),
    q(target.label), args.trim(),
  ].join(" ");
  async function start() {
    if (running) return;
    setRunning(true);
    setError("");
    try {
      await request<string>("docker_run", { id: target.session, image: target.id, options: option });
      if (remember) saveTemplate({ name, restart, ports, mounts, args, entrypoint });
      launched();
    } catch (error) {
      setError(message(error));
    } finally {
      setRunning(false);
    }
  }
  return <Modal title="从镜像启动容器" dismiss={() => { if (!running) close(); }}>
    <form onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <div className="dialog-content launch-form">
        <p className="mono" title={target.id}>{target.label}</p>
        <div className="launch-head">
          <label>容器名<input value={name} placeholder="自动生成" onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>重启策略<select value={restart} onChange={(event) => setForm({ ...form, restart: event.target.value })}>
            <option value="no">不重启</option><option value="on-failure">失败时</option><option value="always">始终</option><option value="unless-stopped">除非手动停止</option>
          </select></label>
        </div>
        <div className="launch-head">
          {fields.map(([key, label, hint]) => <label key={key}>{label}{key === "args" ? "" : "（每行一项）"}
            <textarea rows={2} value={form[key]} placeholder={hint} spellCheck={false} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
          </label>)}
        </div>
        <label className="file-name-input">覆盖入口<input value={entrypoint}
          placeholder={imageDefaults?.Config?.Entrypoint?.[0] ?? "使用镜像默认入口"} onChange={(event) => setForm({ ...form, entrypoint: event.target.value })} /></label>
        {imageDefaults?.Config?.Cmd?.length ? <p className="muted mono">默认命令 {imageDefaults.Config.Cmd.join(" ")}</p> : null}
        {Object.keys(imageDefaults?.Config?.ExposedPorts ?? {}).map((port) => <button key={port} type="button" className="pill"
          title="填入端口映射" onClick={() => {
            const internal = port.replace(/\/tcp$/, "");
            const external = internal === "80" ? "8080" : internal.split("/")[0];
            const mapping = external + ":" + internal;
            if (!values(ports).includes(mapping)) setForm({ ...form, ports: [...values(ports), mapping].join("\n") });
          }}>{port}</button>)}
        <div className="launch-preview"><span>命令预览</span><pre>{preview}</pre></div>
        <label className="checkbox"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />保存为启动模板，环境变量需重新输入</label>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={running} onClick={close}>取消</button>
        <button type="button" className="pill" disabled={running} onClick={() => { saveTemplate({ name, restart, ports, mounts, args, entrypoint }); close(); }}>仅保存模板</button>
        <button className="pill primary" disabled={running}>{running ? "正在启动…" : "创建并启动"}</button>
      </footer>
    </form>
  </Modal>;
}
