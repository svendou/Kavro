import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { message, request } from "./data";
import { PasswordVisibility } from "./PasswordInput";
import { configSnapshot, portableSnapshot, replaceSnapshot, updateConfig } from "./settings";
import { decryptSnapshot, encryptSnapshot } from "./syncCrypto";

type RemoteSnapshot = { sha: string; content: string };
type DeviceCode = { device_code: string; user_code: string; interval: number; expires_in: number };
type RequestState = {
  direction: "upload" | "download" | "local"; before: string;
  snapshot: Record<string, unknown>; remote?: Record<string, unknown>; sha?: string;
};
function snapshotCounts(snapshot: Record<string, unknown>) {
  const legacy = snapshot["kavro-hosts"];
  const hosts = new Set(Array.isArray(legacy) ? legacy.flatMap((host) => typeof host?.id === "string" ? [host.id] : []) : []);
  for (const [key, value] of Object.entries(snapshot)) {
    if (!key.startsWith("kavro-host:")) continue;
    const id = key.slice("kavro-host:".length);
    if (value) hosts.add(id); else hosts.delete(id);
  }
  const keys = Object.keys(snapshot);
  return hosts.size + " 台主机 · " + keys.filter((key) => key.startsWith("kavro-group:")).length + " 个分组 · "
    + keys.filter((key) => key.startsWith("kavro-command:")).length + " 条指令";
}
const targetKey = "kavro-sync-target";
let sessionToken = "";

function readTarget() {
  try { return JSON.parse(localStorage.getItem(targetKey) ?? '""') as string; }
  catch { return ""; }
}

function SecretField({ label, value, placeholder, disabled, change, hint }: {
  label: string; value: string; placeholder: string; disabled: boolean; change: (value: string) => void; hint?: string;
}) {
  const [visible, setVisible] = useState(false);
  return <div>
    <label>{label}<span className="password-control">
      <input type={visible ? "text" : "password"} autoComplete="off" spellCheck={false}
        value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => change(event.target.value)} />
      <PasswordVisibility label={label} visible={visible} toggle={() => setVisible(!visible)} />
    </span></label>
    {hint && <p className="secret-hint muted" role="status">{hint}</p>}
  </div>;
}

export function GitHubSync() {
  const [repository, setRepository] = useState(readTarget);
  const [token, setToken] = useState(sessionToken);
  const [saved, setSaved] = useState(false);
  const touched = useRef(false);
  useEffect(() => {
    let mounted = true;
    void request<string | null>("github_saved_token").then((value) => {
      if (!mounted || !value) return;
      setSaved(true);
      if (!touched.current && !sessionToken) { sessionToken = value; setToken(value); }
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);
  const [clientId, setClientId] = useState("");
  const [password, setPassword] = useState("");
  const [method, setMethod] = useState<"token" | "device">("token");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState(false);
  const [device, setDevice] = useState<{ code: DeviceCode; clientId: string }>();
  const [prepared, setPrepared] = useState<RequestState>();
  const inFlight = useRef(false);

  function setAccess(value: string) {
    touched.current = true;
    sessionToken = value;
    setToken(value);
    setPrepared(undefined);
  }
  function report(value: string, error = false) {
    setStatus(value);
    setFailure(error);
  }
  async function login() {
    setBusy(true);
    try {
      const invite = await request<DeviceCode>("github_device_start", { clientId: clientId.trim() });
      setDevice({ code: invite, clientId: clientId.trim() });
      report("等待 GitHub 授权");
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!device) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const expiry = Date.now() + device.code.expires_in * 1000;
    let seconds = Math.max(5, device.code.interval);
    async function poll() {
      if (!device || !active) return;
      if (Date.now() >= expiry) { report("设备码已过期", true); setDevice(undefined); return; }
      try {
        const result = await request<{ access_token?: string; error?: string }>("github_device_poll", {
          clientId: device.clientId, deviceCode: device.code.device_code,
        });
        if (!active) return;
        if (result.access_token) {
          setAccess(result.access_token);
          setDevice(undefined);
          report("GitHub 已授权");
          return;
        }
        if (result.error === "slow_down") seconds += 5;
        else if (result.error !== "authorization_pending") {
          setDevice(undefined);
          report("GitHub 未完成授权", true);
          return;
        }
      } catch (error) {
        if (active) { setDevice(undefined); report(message(error), true); }
        return;
      }
      timer = setTimeout(() => void poll(), seconds * 1000);
    }
    timer = setTimeout(() => void poll(), seconds * 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [device]);

  async function prepare(direction: "upload" | "download") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    report("正在读取同步状态…");
    try {
      const endpoint = { repository: repository.trim(), token: token.trim() };
      const remote = await request<RemoteSnapshot | null>("github_read", endpoint);
      const remoteData = remote ? await decryptSnapshot(remote.content, password) : undefined;
      if (direction === "download" && !remoteData) throw new Error("仓库中没有同步文件");
      updateConfig({ [targetKey]: endpoint.repository });
      const local = configSnapshot();
      setPrepared({ direction, before: JSON.stringify(local), snapshot: direction === "download" ? remoteData! : portableSnapshot(local), remote: remoteData, sha: remote?.sha });
      report("");
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  async function apply() {
    if (!prepared || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      if (JSON.stringify(configSnapshot()) !== prepared.before) throw new Error("本机配置已变化，请重新读取同步状态");
      if (prepared.direction !== "upload") {
        await replaceSnapshot(prepared.snapshot);
        report("已恢复到本机");
      } else {
        const content = await encryptSnapshot(prepared.snapshot, password);
        await request("github_write", { repository: repository.trim(), token: token.trim(), content, sha: prepared.sha });
        report("已加密上传");
      }
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; setPrepared(undefined); }
  }

  async function localBackup(save: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    try {
      const before = configSnapshot();
      const content = await request<string | null>("local_backup", { content: save ? await encryptSnapshot(portableSnapshot(before), password) : null });
      if (content === null) return;
      if (save) report("已导出加密备份");
      else setPrepared({ direction: "local", before: JSON.stringify(before), snapshot: await decryptSnapshot(content.trim(), password) });
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  const enabled = Boolean(repository.trim() && token.trim() && password.length >= 12);
  return <div className="sync-form">
    <h3>GitHub 同步</h3>
    <label>私有仓库<input value={repository} onChange={(event) => { setRepository(event.target.value); setPrepared(undefined); }}
      placeholder="owner/repository" disabled={busy} /></label>
    <fieldset className="auth-options" aria-label="GitHub 授权方式">
      <label><input type="radio" checked={method === "token"} disabled={busy} name="github-auth" onChange={() => { setMethod("token"); setDevice(undefined); }} /><span>令牌</span></label>
      <label><input type="radio" checked={method === "device"} disabled={busy} name="github-auth" onChange={() => setMethod("device")} /><span>GitHub 登录</span></label>
    </fieldset>
    {method === "token" ? <SecretField key="token" label="仓库令牌" value={token} disabled={busy}
      placeholder="细粒度令牌，需 Contents 读写权限" change={setAccess} />
      : <>
        <label>OAuth Client ID<input autoComplete="off" value={clientId} disabled={busy || !!device}
          placeholder="启用 Device Flow 的 GitHub OAuth App" onChange={(event) => setClientId(event.target.value)} /></label>
        {device ? <div className="sync-method">
          <button type="button" className="pill" onClick={() => void openUrl("https://github.com/login/device").catch((error) => report(message(error), true))}>打开授权页</button>
          <code>{device.code.user_code}</code>
          <button type="button" className="pill" onClick={() => setDevice(undefined)}>取消</button>
        </div> : <button type="button" className="pill" disabled={busy || !clientId.trim()} onClick={() => void login()}>授权登录</button>}
        {token && <button type="button" className="text-action" onClick={() => { setAccess(""); report("已退出授权"); }}>退出授权</button>}
      </>}
    <div className="sync-method">
      <button type="button" className="pill" disabled={busy || !token.trim()} onClick={() => {
        void request("github_saved_token", { save: token.trim() }).then(() => { setSaved(true); report("令牌已存入系统凭据库"); })
          .catch((failure) => report(message(failure), true));
      }}>记住令牌</button>
      {saved && <button type="button" className="pill" disabled={busy} onClick={() => {
        void request("github_saved_token", { save: "" }).then(() => { setSaved(false); setAccess(""); report("已清除保存的令牌"); })
          .catch((failure) => report(message(failure), true));
      }}>清除已保存令牌</button>}
    </div>
    <SecretField key="passphrase" label="加密口令" value={password} disabled={busy} placeholder="至少 12 个字符"
      change={(value) => { setPassword(value); setPrepared(undefined); }}
      hint={password.length > 0 && password.length < 12 ? `还需输入 ${12 - password.length} 个字符` : undefined} />
    <p className="muted">在本机加密设置、SSH 主机和快捷指令。其他设备须使用同一口令。系统凭据库中的 SSH 密码与口令独立保存。</p>
    {prepared ? <div className="sync-confirm">
      <p>本机 · {snapshotCounts(JSON.parse(prepared.before))}</p>
      <p>{prepared.direction === "local" ? "备份文件" : "远端"} · {prepared.remote || prepared.direction === "local"
        ? snapshotCounts(prepared.remote ?? prepared.snapshot) : "暂无备份"}</p>
      <p>{prepared.direction !== "upload" ? "恢复会替换本机配置，当前配置会先备份。" :
        prepared.sha ? "上传会替换仓库中的加密配置。" : "在仓库中创建加密配置文件。"}</p>
      <div className="sync-method"><button type="button" className="pill" disabled={busy} onClick={() => setPrepared(undefined)}>取消</button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void apply()}>
          {prepared.direction !== "upload" ? "确认恢复" : "确认上传"}</button></div>
    </div> : <div className="sync-method">
      <button type="button" className="pill" disabled={busy || !enabled} onClick={() => void prepare("download")}>恢复到本机</button>
      <button type="button" className="pill primary" disabled={busy || !enabled} onClick={() => void prepare("upload")}>加密上传</button>
    </div>}
    {!prepared && <div className="sync-method">
      <button type="button" className="pill" disabled={busy || password.length < 12} onClick={() => void localBackup(true)}>导出加密备份</button>
      <button type="button" className="pill" disabled={busy || password.length < 12} onClick={() => void localBackup(false)}>导入加密备份</button>
    </div>}
    {status && <p role={failure ? "alert" : "status"} className={failure ? "inline-error" : "muted"}>{status}</p>}
  </div>;
}
