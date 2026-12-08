import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Github, HardDrive, Import, Lock } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { message, request } from "./data";
import { PasswordVisibility } from "./PasswordInput";
import { configSnapshot, portableSnapshot, replaceSnapshot, updateConfig } from "./settings";
import { decryptSnapshot, encryptSnapshot } from "./syncCrypto";

type SyncRepository = { login: string; repository: string };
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
const devicePage = "https://github.com/login/device";
let sessionToken = "";
let sessionLogin = "";

function readTarget() {
  try { return JSON.parse(localStorage.getItem(targetKey) ?? '""') as string; }
  catch { return ""; }
}

function SecretField({ label, value, placeholder, disabled, change, compact }: {
  label: string; value: string; placeholder: string; disabled: boolean; change: (value: string) => void; compact?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const field = <span className={"password-control" + (compact ? " sync-password" : "")}>
    <input aria-label={label} type={visible ? "text" : "password"} autoComplete="off" spellCheck={false}
      value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => change(event.target.value)} />
    {compact && !disabled && <span className="sync-count mono" aria-hidden="true">{value.length} / 12</span>}
    <PasswordVisibility label={label} visible={visible} toggle={() => setVisible(!visible)} />
  </span>;
  return compact ? field : <label>{label}{field}</label>;
}

function SyncCard({ title, description, icon, action, children }: {
  title: string; description?: string; icon: ReactNode; action?: ReactNode; children?: ReactNode;
}) {
  const heading = useId();
  return <section className="sync-card" aria-labelledby={heading}>
    <header className="sync-card-heading">
      <span className="sync-card-icon" aria-hidden="true">{icon}</span>
      <div><h3 id={heading}>{title}</h3>{description && <p>{description}</p>}</div>
      {action && <div className="sync-card-action">{action}</div>}
    </header>
    {children}
  </section>;
}

export function GitHubSync({ proxy, openImport }: { proxy: string; openImport: () => void }) {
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
  const [loginName, setLoginName] = useState(sessionLogin);
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [method, setMethod] = useState<"token" | "device">("device");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState(false);
  const [localStatus, setLocalStatus] = useState(false);
  const [device, setDevice] = useState<DeviceCode>();
  const deviceHeading = useRef<HTMLHeadingElement>(null);
  const [prepared, setPrepared] = useState<RequestState>();
  const inFlight = useRef(false);

  function setAccess(value: string) {
    touched.current = true;
    sessionToken = value;
    sessionLogin = "";
    setLoginName("");
    setToken(value);
    setPrepared(undefined);
  }
  function report(value: string, error = false, local = false) {
    setLocalStatus(local);
    setStatus(value);
    setFailure(error);
  }
  async function setupRepository(access: string, existing = repository.trim()) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    report("正在准备私有同步仓库…");
    try {
      const target = await request<SyncRepository>("github_sync_repository", { token: access, existing: existing || null, proxy });
      sessionLogin = target.login;
      setLoginName(target.login);
      setRepository(target.repository);
      updateConfig({ [targetKey]: target.repository });
      try {
        await request("github_saved_token", { save: access });
        setSaved(true);
        report("已连接 GitHub，输入加密口令即可同步");
      } catch (error) {
        report("已连接 GitHub · " + message(error), true);
      }
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  async function login() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    report("正在获取 GitHub 设备码…");
    try {
      setDevice(await request<DeviceCode>("github_device_start", { proxy }));
      report("等待 GitHub 授权");
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  async function signOut() {
    try {
      await request("github_saved_token", { save: "" });
      setSaved(false);
    } catch (error) {
      if (saved) { report(message(error), true); return; }
    }
    setDevice(undefined);
    setAccess("");
    report("已断开 GitHub");
  }

  useEffect(() => {
    if (!device) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const expiry = Date.now() + device.expires_in * 1000;
    let seconds = Math.max(5, device.interval);
    deviceHeading.current?.focus();
    async function poll() {
      if (!device || !active) return;
      if (Date.now() >= expiry) { report("设备码已过期，请重新连接 GitHub", true); setDevice(undefined); return; }
      try {
        const result = await request<{ access_token?: string; error?: string }>("github_device_poll", {
          deviceCode: device.device_code, proxy,
        });
        if (!active) return;
        if (result.access_token) {
          setAccess(result.access_token);
          setDevice(undefined);
          const existing = repository.trim();
          setRepository("");
          await setupRepository(result.access_token, existing);
          return;
        }
        if (result.error === "slow_down") seconds += 5;
        else if (result.error !== "authorization_pending") {
          setDevice(undefined);
          report(result.error === "expired_token" ? "设备码已过期，请重新连接 GitHub"
            : result.error === "access_denied" ? "GitHub 授权已取消" : "GitHub 未完成授权，请重新连接", true);
          return;
        }
      } catch {
        if (active) report("暂时无法检查授权状态，正在重试", true);
      }
      if (active) timer = setTimeout(() => void poll(), Math.min(seconds * 1000, Math.max(0, expiry - Date.now())));
    }
    timer = setTimeout(() => void poll(), seconds * 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [device, proxy]);

  async function prepare(direction: "upload" | "download") {
    if (!confirmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    report("正在读取同步状态…");
    try {
      const endpoint = { repository: repository.trim(), token: token.trim(), proxy };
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
        await replaceSnapshot(prepared.snapshot, prepared.direction === "local");
        report("已恢复到本机", false, prepared.direction === "local");
      } else {
        const content = await encryptSnapshot(prepared.snapshot, password);
        await request("github_write", { repository: repository.trim(), token: token.trim(), content, sha: prepared.sha, proxy });
        report("已加密上传");
      }
    } catch (error) { report(message(error), true, prepared.direction === "local"); }
    finally { setBusy(false); inFlight.current = false; setPrepared(undefined); }
  }

  async function localBackup(save: boolean) {
    if (!confirmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    report("", false, true);
    try {
      const before = configSnapshot();
      const content = await request<string | null>("local_backup", { content: save ? await encryptSnapshot(before, password) : null });
      if (content === null) return;
      if (save) report("已导出加密备份", false, true);
      else setPrepared({ direction: "local", before: JSON.stringify(before), snapshot: await decryptSnapshot(content.trim(), password) });
    } catch (error) { report(message(error), true, true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  const connected = Boolean(repository.trim() && token.trim());
  const enabled = connected && confirmed;
  const feedback = status && <p role={failure ? "alert" : "status"} className={"sync-status " + (failure ? "inline-error" : "muted")}>{status}</p>;
  const confirmation = prepared && <div className="sync-confirm sync-card-body">
    <p>本机 · {snapshotCounts(JSON.parse(prepared.before))}</p>
    <p>{prepared.direction === "local" ? "备份文件" : "远端"} · {prepared.remote || prepared.direction === "local"
      ? snapshotCounts(prepared.remote ?? prepared.snapshot) : "暂无备份"}</p>
    <p>{prepared.direction !== "upload" ? "恢复会替换本机配置，当前配置会先备份。" :
      prepared.sha ? "上传会替换仓库中的加密配置。" : "在仓库中创建加密配置文件。"}</p>
    <div className="sync-method"><button type="button" className="pill" disabled={busy} onClick={() => setPrepared(undefined)}>取消</button>
      <button type="button" className="pill primary" disabled={busy} onClick={() => void apply()}>
        {prepared.direction === "upload" ? "确认上传" : "确认恢复"}</button></div>
  </div>;

  return <div className="sync-settings">
    <SyncCard title="加密口令" icon={<Lock size={15} />} action={
      <span className={"sync-badge" + (confirmed ? " confirmed" : "")}>{confirmed ? "已确认" : "未确认"}</span>
    }>
      <form className="sync-passphrase" onSubmit={(event) => {
        event.preventDefault();
        if (busy || confirmed || password.length < 12) return;
        setConfirmed(true);
        report("");
      }}>
        <SecretField key="passphrase" label="加密口令" value={password} disabled={busy || confirmed} compact
          placeholder="输入至少 12 个字符" change={setPassword} />
        {confirmed
          ? <button type="button" className="pill" disabled={busy} onClick={() => {
            setConfirmed(false); setPrepared(undefined); report("");
          }}>修改口令</button>
          : <button type="submit" className="pill primary" disabled={busy || password.length < 12}>确认口令</button>}
      </form>
      <p className="sync-card-note">配置在本机加密。恢复时需要使用同一口令。</p>
    </SyncCard>

    <SyncCard title="GitHub 云同步" icon={<Github size={16} />}
      description={connected ? (loginName ? "@" + loginName + " · " : "") + repository : "通过私有仓库跨设备同步加密配置。"}
      action={device ? undefined : connected ? <button type="button" className="pill" disabled={busy}
        onClick={() => void signOut()}>断开连接</button> : <button type="button" className="pill primary" disabled={busy}
        onClick={() => void (token ? setupRepository(token) : login())}>{token ? "准备私有仓库" : "连接 GitHub"}</button>}>
      {device ? <section className="sync-device sync-card-body" aria-labelledby="github-device-heading">
        <h3 id="github-device-heading" tabIndex={-1} ref={deviceHeading}>授权 GitHub</h3>
        <p className="muted">复制设备码，在 GitHub 页面粘贴并完成授权。</p>
        <code className="sync-device-code" aria-label="GitHub 设备码">{device.user_code}</code>
        <div className="sync-method">
          <button type="button" className="pill" onClick={() => void writeText(device.user_code)
            .then(() => report("设备码已复制")).catch((error) => report(message(error), true))}>复制设备码</button>
          <button type="button" className="pill primary" onClick={() => void openUrl(devicePage)
            .then(() => report("等待 GitHub 授权")).catch((error) => report(message(error), true))}>打开 GitHub</button>
          <button type="button" className="pill" onClick={() => { setDevice(undefined); report(""); }}>取消授权</button>
        </div>
        {feedback}
      </section> : <>
        {connected && <div className="sync-method sync-card-body">
          <button type="button" className="pill" disabled={busy || !enabled} onClick={() => void prepare("download")}>恢复到本机</button>
          <button type="button" className="pill primary" disabled={busy || !enabled} onClick={() => void prepare("upload")}>加密上传</button>
        </div>}
        {prepared?.direction !== "local" && confirmation}
        <details className="sync-advanced sync-card-body">
          <summary>使用现有仓库或令牌</summary>
          <div className="sync-form">
            <label>私有仓库<input value={repository} onChange={(event) => { setRepository(event.target.value); setPrepared(undefined); }}
              placeholder="owner/repository" disabled={busy} /></label>
            <button type="button" className="pill" disabled={busy} onClick={() => setMethod(method === "token" ? "device" : "token")}>
              {method === "token" ? "收起仓库令牌" : "使用仓库令牌"}
            </button>
            {method === "token" && <>
              <SecretField key="token" label="仓库令牌" value={token} disabled={busy}
                placeholder="需要 Contents 读写权限" change={setAccess} />
              <div className="sync-method">
                <button type="button" className="pill" disabled={busy || !token.trim()} onClick={() => {
                  void request("github_saved_token", { save: token.trim() }).then(() => { setSaved(true); report("令牌已存入系统凭据库"); })
                    .catch((error) => report(message(error), true));
                }}>记住令牌</button>
                {saved && <button type="button" className="pill" disabled={busy} onClick={() => void signOut()}>清除令牌</button>}
              </div>
            </>}
          </div>
        </details>
        {!localStatus && feedback && <div className="sync-card-note">{feedback}</div>}
      </>}
    </SyncCard>

    <SyncCard title="本地加密备份" icon={<HardDrive size={16} />} description="将加密配置导出到本机，或从备份恢复。"
      action={<div className="sync-method">
        <button type="button" className="pill" disabled={busy || !confirmed} onClick={() => void localBackup(true)}>导出备份</button>
        <button type="button" className="pill" disabled={busy || !confirmed} onClick={() => void localBackup(false)}>导入备份</button>
      </div>}>
      {prepared?.direction === "local" && confirmation}
      {!confirmed && <p className="sync-card-note">确认加密口令后可导入或导出。</p>}
      {localStatus && feedback && <div className="sync-card-note">{feedback}</div>}
    </SyncCard>
    <SyncCard title="导入三方配置" icon={<Import size={16} />} description="迁移 OpenSSH、MobaXterm、Xshell 和 FinalShell 的 SSH 会话。"
      action={<button type="button" className="pill" onClick={openImport}>打开导入</button>} />
  </div>;
}
