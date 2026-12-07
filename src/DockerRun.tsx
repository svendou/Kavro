import { useEffect, useState } from "react";
import { message, request } from "./data";
import { Modal, SelectField } from "./ui";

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
  const [preview, setPreview] = useState("");
  const [previewError, setPreviewError] = useState("");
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
  const exposedPorts = Object.keys(imageDefaults?.Config?.ExposedPorts ?? {});
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      const options = { name: name.trim(), restart, ports: values(ports), mounts: values(mounts), env: values(env), args, entrypoint: entrypoint.trim() };
      void request<string>("docker_run_preview", { image: target.id, options }).then((value) => {
        if (current) { setPreview(value); setPreviewError(""); }
      }).catch((failure) => {
        if (current) { setPreview(""); setPreviewError(message(failure)); }
      });
    }, 120);
    return () => { current = false; window.clearTimeout(timer); };
  }, [target.id, name, restart, ports, mounts, env, args, entrypoint]);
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
  return <Modal size="medium" title="从镜像启动容器" dismiss={() => { if (!running) close(); }}>
    <form className="fixed-form" onSubmit={(event) => { event.preventDefault(); void start(); }}>
      <div className="dialog-content launch-form form-contents">
        <p className="mono" title={target.id}>{target.label}</p>
        <div className="launch-head">
          <label>容器名<input value={name} placeholder="自动生成" onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <div className="settings-field"><span>重启策略</span><SelectField label="重启策略" value={restart}
            change={(next) => setForm({ ...form, restart: next })} options={[
              { value: "no", label: "不重启" }, { value: "on-failure", label: "失败时" },
              { value: "always", label: "始终" }, { value: "unless-stopped", label: "除非手动停止" },
            ]} /></div>
        </div>
        <div className="launch-head">
          {fields.map(([key, label, hint]) => <label key={key}>{label}{key === "args" ? "" : "（每行一项）"}
            <textarea rows={2} value={form[key]} placeholder={hint} spellCheck={false} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
          </label>)}
        </div>
        <label className="file-name-input">覆盖入口<input value={entrypoint}
          placeholder={imageDefaults?.Config?.Entrypoint?.[0] ?? "使用镜像默认入口"} onChange={(event) => setForm({ ...form, entrypoint: event.target.value })} />
          {Boolean(imageDefaults?.Config?.Cmd?.length) && <small className="muted mono">默认命令 {imageDefaults?.Config?.Cmd?.join(" ")}</small>}
        </label>
        {exposedPorts.length > 0 && <div className="exposed-ports"><span className="muted">暴露端口</span>
          {exposedPorts.map((port) => <button key={port} type="button" className="pill"
          title="填入端口映射" onClick={() => {
            const internal = port.replace(/\/tcp$/, "");
            const external = internal === "80" ? "8080" : internal.split("/")[0];
            const mapping = external + ":" + internal;
            if (!values(ports).includes(mapping)) setForm({ ...form, ports: [...values(ports), mapping].join("\n") });
          }}>{port}</button>)}
        </div>}
        <div className="launch-preview"><span>命令预览</span>
          {previewError ? <p className="inline-error" role="status">{previewError}</p> : <pre>{preview}</pre>}
        </div>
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
