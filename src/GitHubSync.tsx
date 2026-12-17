import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { Github, HardDrive, Import, LockKeyhole } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { message, request } from "./data";
import { PasswordVisibility } from "./PasswordInput";
import { portableSnapshot, readConfigRevision, replaceSnapshot } from "./settings";
import type { ConfigRevision } from "./settings";
import { decryptSnapshot, encryptSnapshot, passwordBackupKey, splitPasswordBackup } from "./syncCrypto";
import type { PasswordBackup } from "./syncCrypto";
import { beginCloudOperation, readSyncTarget, recordSyncedSnapshot, syncConnectionChanged, syncIntervals } from "./automaticSync";
import type { AutomaticSync, RemoteBackup, SavedGitHub } from "./automaticSync";
import { SelectField } from "./ui";

type SyncRepository = { login: string; repository: string };
type DeviceCode = { device_code: string; user_code: string; interval: number; expires_in: number };
type BackupPreview = { before: ConfigRevision; snapshot: Record<string, unknown> };
type RequestState = BackupPreview & ({ direction: "local"; remote?: never } | {
  direction: "upload" | "download"; remote?: Record<string, unknown>; sha?: string; branch: string;
  repository: string; account: SavedGitHub; passwords?: PasswordBackup;
  passwordReadFailures: number;
});
async function updateSyncCheckpoint(preview: Exclude<RequestState, { direction: "local" }>) {
  try {
    await recordSyncedSnapshot(preview.before, preview.repository, preview.branch, preview.snapshot);
    return "";
  } catch (error) {
    return "自动同步状态未能更新。" + message(error);
  }
}

function snapshotStats(snapshot: Record<string, unknown>) {
  const legacy = snapshot["kavro-hosts"];
  const hosts = new Set(Array.isArray(legacy) ? legacy.flatMap((host) => typeof host?.id === "string" ? [host.id] : []) : []);
  for (const [key, value] of Object.entries(snapshot)) {
    if (!key.startsWith("kavro-host:")) continue;
    const id = key.slice("kavro-host:".length);
    if (value) hosts.add(id); else hosts.delete(id);
  }
  const keys = Object.keys(snapshot);
  return { hosts: hosts.size, groups: keys.filter((key) => key.startsWith("kavro-group:")).length,
    commands: keys.filter((key) => key.startsWith("kavro-command:")).length };
}
function snapshotCounts(snapshot: Record<string, unknown>) {
  const { hosts, groups, commands } = snapshotStats(snapshot);
  const databases = snapshot["kavro-db-profiles"];
  return hosts + " 台主机 · " + groups + " 个分组 · " + commands + " 条指令 · " + (Array.isArray(databases) ? databases.length : 0) + " 个数据库连接";
}
const minimumPassphraseLength = 12;
const devicePage = "https://github.com/login/device";


function SecretField({ label, value, placeholder, disabled, change, compact, inputRef }: {
  label: string; value: string; placeholder: string; disabled: boolean; change: (value: string) => void; compact?: boolean; inputRef?: Ref<HTMLInputElement>;
}) {
  const [visible, setVisible] = useState(false);
  const field = <span className={"password-control" + (compact ? " sync-password" : "")}>
    <input ref={inputRef} aria-label={label} type={visible ? "text" : "password"} autoComplete="off" spellCheck={false}
      value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => change(event.target.value)} />
    {compact && !disabled && <span className="sync-count mono" aria-hidden="true">{value.length} / {minimumPassphraseLength}</span>}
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

export function GitHubSync({ proxy, openImport, automaticSync }: { proxy: string; openImport: () => void; automaticSync: AutomaticSync }) {
  const [repository, setRepository] = useState("");
  const [token, setToken] = useState("");
  const [tokenNeedsSetup, setTokenNeedsSetup] = useState(false);
  const explicitRepository = useRef(false);
  const [savedAccount, setSavedAccount] = useState<SavedGitHub | null>(null);
  const touched = useRef(false);
  const [credentialError, setCredentialError] = useState("");
  const [credentialRetry, setCredentialRetry] = useState(0);
  useEffect(() => {
    let mounted = true;
    let revision = 0;
    function refreshAccount(interactive = false) {
      const expected = ++revision;
      void request<SavedGitHub | null>("github_saved_token", { background: !interactive }).then((value) => {
        if (!mounted || touched.current || explicitRepository.current || expected !== revision) return;
        setCredentialError("");
        setSavedAccount(value);
        setToken(value?.token ?? "");
        setRepository(value ? value.repository ?? readSyncTarget() : "");
        setPrepared((preview) => preview?.direction === "local" ? preview : undefined);
        setLoginName("");
      }).catch((error) => { if (mounted && expected === revision) setCredentialError(message(error)); });
    }
    const listener = listen(syncConnectionChanged, () => refreshAccount());
    refreshAccount(credentialRetry > 0);
    return () => {
      mounted = false;
      void listener.then((unlisten) => unlisten());
    };
  }, [credentialRetry]);
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [recovery, setRecovery] = useState<"download" | "local">();
  const [rememberPassphrase, setRememberPassphrase] = useState(true);
  const [passphraseError, setPassphraseError] = useState("");
  const passphraseEdited = useRef(false);
  const [overwriteEmpty, setOverwriteEmpty] = useState(false);
  useEffect(() => {
    let active = true;
    void request<string | null>("sync_saved_passphrase", { background: credentialRetry === 0 }).then((value) => {
      if (!active) return;
      setPassphraseError("");
      if (passphraseEdited.current || !value || value.length < minimumPassphraseLength) return;
      setPassword(value);
      setConfirmed(true);
      setRecovery(undefined);
    }).catch((error) => { if (active) setPassphraseError(message(error)); });
    return () => { active = false; };
  }, [credentialRetry]);
  const passphraseInput = useRef<HTMLInputElement>(null);
  const [method, setMethod] = useState<"token" | "device">("device");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState(false);
  const [localStatus, setLocalStatus] = useState(false);
  const [passwordRetry, setPasswordRetry] = useState<"upload" | PasswordBackup>();
  const [device, setDevice] = useState<DeviceCode>();
  const deviceHeading = useRef<HTMLHeadingElement>(null);
  const [prepared, setPrepared] = useState<RequestState>();
  const inFlight = useRef(false);

  function setAccess(value: string) {
    touched.current = true;
    setLoginName("");
    setToken(value);
    setPrepared(undefined);
    setRecovery(undefined);
  }
  function report(value: string, error = false, local = false) {
    setLocalStatus(local);
    setPasswordRetry(undefined);
    setStatus(value);
    setFailure(error);
  }
  async function setupRepository(access: string, existing = repository.trim()) {
    if (inFlight.current) return;
    const finish = beginCloudOperation();
    if (!finish) { report("自动同步进行中，请稍后重试"); return; }
    inFlight.current = true;
    setBusy(true);
    report("正在准备私有同步仓库…");
    try {
      const target = await request<SyncRepository>("github_sync_repository", { token: access, existing: existing || null, proxy });
      const account = await request<SavedGitHub>("github_saved_token", { save: access, repository: target.repository });
      setLoginName(target.login);
      setRepository(target.repository);
      explicitRepository.current = false;
      touched.current = false;
      setTokenNeedsSetup(false);
      setSavedAccount(account);
      report("私有仓库已连接。点击「上传」可在私有仓库保存加密备份。");
    } catch (error) { report(message(error), true); }
    finally { setBusy(false); inFlight.current = false; finish(); }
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
    if (inFlight.current || !savedAccount) return;
    const finish = beginCloudOperation();
    if (!finish) { report("自动同步进行中，请稍后重试"); return; }
    inFlight.current = true;
    setBusy(true);
    try {
      await request("github_saved_token", { save: "", expected: savedAccount });
      setSavedAccount(null);
      setDevice(undefined);
      setAccess("");
      setRepository("");
      setTokenNeedsSetup(false);
      explicitRepository.current = false;
      touched.current = false;
      report("已断开 GitHub");
    } catch (error) {
      report(message(error), true);
    } finally {
      setBusy(false);
      inFlight.current = false;
      finish();
    }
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
          setTokenNeedsSetup(true);
          if (!explicitRepository.current) setRepository("");
          setAccess(result.access_token);
          setDevice(undefined);
          await setupRepository(result.access_token, explicitRepository.current ? repository.trim() : "");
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

  async function verifySavedAccount() {
    const saved = await request<SavedGitHub | null>("github_saved_token", { background: true });
    if (!saved || saved.token !== savedAccount?.token || saved.repository !== savedAccount.repository) {
      throw new Error("GitHub 连接已变化，请重新打开同步设置。");
    }
    return saved;
  }

  async function prepare(direction: "upload" | "download", { unlock = false, authorizePasswords = false } = {}) {
    if ((!confirmed && !unlock) || inFlight.current || !repository.trim() || !token.trim()) return;
    const finish = beginCloudOperation();
    if (!finish) { report("自动同步进行中，请稍后重试"); return; }
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    setOverwriteEmpty(false);
    report("正在读取同步状态…");
    try {
      const account = await verifySavedAccount();
      const before = await readConfigRevision();
      const endpoint = { repository: repository.trim(), token: account.token, proxy };
      const { branch, snapshot: remote } = await request<RemoteBackup>("github_read", endpoint);
      const remoteData = remote ? splitPasswordBackup(await decryptSnapshot(remote.content, password)) : undefined;
      if (direction === "download" && !remoteData) throw new Error("该仓库还没有 Kavro 加密备份。请在原设备点击「上传」，或选择存有备份的仓库。");
      if (unlock) await confirmPassphrase();
      const snapshot = direction === "download" ? remoteData!.config : portableSnapshot(before.values);
      let passwords = remoteData?.passwords;
      let passwordReadFailures = 0;
      if (direction === "upload") {
        const saved = await request<{ passwords: PasswordBackup; failed: number }>("collect_sync_passwords", {
          expected: before, authorize: authorizePasswords,
        });
        passwords = { ...passwords, ...saved.passwords };
        passwordReadFailures = saved.failed;
      }
      if (passwords) passwords = await request<PasswordBackup>("match_sync_passwords", { snapshot, passwords });
      setPrepared({ direction, before, snapshot, passwords, passwordReadFailures,
        remote: remoteData?.config, sha: remote?.sha, branch, account, repository: endpoint.repository });

      report("");
    } catch (error) {
      report(message(error), true);
    } finally { setBusy(false); inFlight.current = false; finish(); }
  }

  async function confirmPassphrase() {
    setConfirmed(true);
    setRecovery(undefined);
    setPassphraseError("");
    try {
      await request("sync_saved_passphrase", { save: rememberPassphrase ? password : "" });
      if (rememberPassphrase) window.dispatchEvent(new Event(syncConnectionChanged));
    } catch (error) {
      setPassphraseError(message(error));
    }
  }

  function beginRecovery(direction: "download" | "local") {
    if (confirmed) {
      if (direction === "download") void prepare("download");
      else void localBackup(false);
      return;
    }
    passphraseEdited.current = true;
    setRecovery(direction);
    setPrepared(undefined);
    report("");
    passphraseInput.current?.focus();
  }

  async function restorePasswords(passwords: PasswordBackup | undefined) {
    if (!passwords || !Object.keys(passwords).length) return { text: "", retry: undefined, warning: false };
    try {
      const { saved, failed, skipped } = await request<{ saved: number; failed: string[]; skipped: number }>(
        "restore_sync_passwords", { passwords, authorize: true });
      const text = [
        saved ? "已恢复 " + saved + " 个 SSH 密码。" : "",
        failed.length ? failed.length + " 个密码未能写入系统凭据库。" : "",
        skipped ? skipped + " 个密码对应的主机配置已变化，已跳过。" : "",
      ].join("");
      const retry = failed.length ? Object.fromEntries(failed.map((id) => [id, passwords[id]])) : undefined;
      return { text, retry, warning: Boolean(failed.length || skipped) };
    } catch (error) {
      return { text: "SSH 密码未能写入系统凭据库。" + message(error), retry: passwords, warning: true };
    }
  }

  async function retryPasswords(passwords: PasswordBackup) {
    if (inFlight.current) return;
    const finish = beginCloudOperation();
    if (!finish) return;
    inFlight.current = true;
    setBusy(true);
    report("正在将 SSH 密码写入系统凭据库…");
    try {
      const result = await restorePasswords(passwords);
      report(result.text, result.warning);
      setPasswordRetry(result.retry);
    } finally { setBusy(false); inFlight.current = false; finish(); }
  }

  async function apply() {
    if (!prepared || inFlight.current || (replacesHostsWithEmpty && !overwriteEmpty)) return;
    const finish = beginCloudOperation();
    if (!finish) { report("自动同步进行中，请稍后重试"); return; }
    inFlight.current = true;
    setBusy(true);
    try {
      if (prepared.direction !== "upload") {
        const options = prepared.direction === "local" ? { local: true } : { account: prepared.account };
        await replaceSnapshot(prepared.snapshot, prepared.before, options);
        if (prepared.direction === "local") {
          report("已恢复到本机", false, true);
        } else {
          if (Object.keys(prepared.passwords ?? {}).length) {
            report("正在将 SSH 密码写入系统凭据库…");
          }
          const result = await restorePasswords(prepared.passwords);
          const checkpointError = await updateSyncCheckpoint(prepared);
          report("已恢复配置。" + result.text + checkpointError, result.warning || Boolean(checkpointError));
          setPasswordRetry(result.retry);
        }
      } else {
        const current = await readConfigRevision();
        if (current.path !== prepared.before.path || current.legacySyncTarget !== prepared.before.legacySyncTarget
          || JSON.stringify(current.values) !== JSON.stringify(prepared.before.values)) {
          throw new Error("本机配置已变化，请重新预览后上传");
        }
        const passwords = prepared.passwords;
        const content = await encryptSnapshot(passwords && Object.keys(passwords).length
          ? { ...prepared.snapshot, [passwordBackupKey]: passwords } : prepared.snapshot, password);
        await request("github_write", { repository: prepared.repository, account: prepared.account,
          content, sha: prepared.sha, branch: prepared.branch, proxy });
        const checkpointError = await updateSyncCheckpoint(prepared);
        const failed = prepared.passwordReadFailures;
        const warning = failed ? "有 " + failed + " 台主机的本机密码无法读取，未更新这些密码。" : "";
        report("已上传并校验云端备份。" + warning + checkpointError, Boolean(failed || checkpointError));
        if (failed) setPasswordRetry("upload");
      }
    } catch (error) { report(message(error), true, prepared.direction === "local"); }
    finally { setBusy(false); inFlight.current = false; setPrepared(undefined); finish(); }
  }

  async function localBackup(save: boolean, unlock = false) {
    if ((!confirmed && !unlock) || inFlight.current || device) return;
    inFlight.current = true;
    setBusy(true);
    setPrepared(undefined);
    report("", false, true);
    try {
      const before = await readConfigRevision();
      const content = await request<string | null>("local_backup", { content: save ? await encryptSnapshot(before.values, password) : null });
      if (content === null) return;
      if (save) report("已导出加密备份", false, true);
      else {
        const snapshot = await decryptSnapshot(content.trim(), password);
        if (unlock) await confirmPassphrase();
        setPrepared({ direction: "local", before, snapshot });
      }
    } catch (error) { report(message(error), true, true); }
    finally { setBusy(false); inFlight.current = false; }
  }

  const connected = !tokenNeedsSetup && Boolean(savedAccount && repository.trim());
  const enabled = connected && confirmed;
  const replacesHostsWithEmpty = prepared?.direction === "upload" && prepared.remote
    && snapshotStats(prepared.remote).hosts > 0 && snapshotStats(prepared.snapshot).hosts === 0;
  const feedback = status && <p role={failure ? "alert" : "status"} className={"sync-status " + (failure ? "inline-error" : "muted")}>{status}</p>;
  const confirmation = prepared && <div className="sync-confirm sync-card-body">
    <p>本机 · {snapshotCounts(prepared.before.values)}</p>
    <p>{prepared.direction === "local" ? "备份文件" : "远端"} · {prepared.remote || prepared.direction === "local"
      ? snapshotCounts(prepared.remote ?? prepared.snapshot) : "暂无备份"}</p>
    <p>{prepared.direction !== "upload" ? "恢复会替换本机配置，当前配置会先备份。" :
      prepared.sha ? "上传会替换仓库中的加密配置。" : "在仓库中创建加密配置文件。"}</p>
    {replacesHostsWithEmpty && <label className="checkbox"><input type="checkbox" checked={overwriteEmpty} disabled={busy}
      onChange={(event) => setOverwriteEmpty(event.target.checked)} />确认用空主机列表覆盖云端备份</label>}
    {prepared.direction !== "local" && <p>已保存的 SSH 密码 · {Object.keys(prepared.passwords ?? {}).length} 个</p>}
    {prepared.direction === "upload" && prepared.passwordReadFailures > 0 && <p role="status">
      有 {prepared.passwordReadFailures} 台主机的本机密码无法读取。云端已匹配的密码会保留。
    </p>}
    <div className="sync-method"><button type="button" className="pill" disabled={busy} onClick={() => setPrepared(undefined)}>取消</button>
      {prepared.direction === "upload" && prepared.passwordReadFailures > 0 && <button type="button" className="pill" disabled={busy}
        onClick={() => void prepare("upload", { authorizePasswords: true })}>授权读取 SSH 密码</button>}
      <button type="button" className="pill primary" disabled={busy || Boolean(replacesHostsWithEmpty && !overwriteEmpty)} onClick={() => void apply()}>
        {prepared.direction === "upload" ? "确认上传" : "确认恢复"}</button></div>
  </div>;

  return <div className="sync-settings">
    {(credentialError || passphraseError) && <div className="sync-method">
      {credentialError && <p className="inline-error" role="alert">{credentialError}</p>}
      <button type="button" className="pill" disabled={busy}
        onClick={() => setCredentialRetry((attempt) => attempt + 1)}>重新读取系统凭据</button>
    </div>}
    <SyncCard title="加密口令" icon={<LockKeyhole size={16} />} action={
      <span className={"sync-badge" + (confirmed ? " confirmed" : "")}>{confirmed ? "已确认" : "未确认"}</span>
    }>
      <form className="sync-passphrase" onSubmit={(event) => {
        event.preventDefault();
        if (busy || device || confirmed || inFlight.current || password.length < minimumPassphraseLength) return;
        if (recovery === "download") void prepare("download", { unlock: true });
        else if (recovery === "local") void localBackup(false, true);
        else {
          inFlight.current = true;
          setBusy(true);
          report("");
          void confirmPassphrase().finally(() => { setBusy(false); inFlight.current = false; });
        }
      }}>
        <SecretField key="passphrase" label="加密口令" value={password} disabled={busy || Boolean(device) || confirmed} compact inputRef={passphraseInput}
          placeholder={recovery ? "输入备份时使用的原口令" : "输入至少 " + minimumPassphraseLength + " 个字符"}
          change={(value) => { passphraseEdited.current = true; setPassword(value); }} />
        {confirmed
          ? <button type="button" className="pill" disabled={busy || Boolean(device)} onClick={() => {
            passphraseEdited.current = true;
            setConfirmed(false); setPrepared(undefined); setPassphraseError(""); report("");
          }}>修改口令</button>
          : <button type="submit" className="pill primary" disabled={busy || Boolean(device) || password.length < minimumPassphraseLength}>
            {recovery ? "解锁备份" : "确认口令"}</button>}
      </form>
      <label className="checkbox"><input type="checkbox" checked={rememberPassphrase} disabled={busy || Boolean(device) || confirmed}
        onChange={(event) => { passphraseEdited.current = true; setRememberPassphrase(event.target.checked); }} />在这台设备记住口令</label>
      {passphraseError && <p className="inline-error" role="alert">{passphraseError}</p>}
      <p className="sync-card-note" role={recovery ? "status" : undefined}>{recovery
        ? "输入备份时设置的原口令，解锁后可预览要恢复的配置。"
        : "配置在本机加密。恢复时需要使用同一口令。"}</p>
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
          <button type="button" className="pill primary" disabled={busy || !enabled} onClick={() => void prepare("upload")}>上传</button>
          <button type="button" className="pill" disabled={busy} onClick={() => beginRecovery("download")}>同步</button>
        </div>}
        {connected && <div className="sync-card-body sync-schedule">
          <h4>自动同步</h4>
          {([["pull", "拉取到本地"], ["push", "上传到 GitHub"]] as const).map(([direction, label]) =>
            <div className="settings-field" key={direction}>
              <span>{label}</span>
              <SelectField label={label} value={String(automaticSync.schedule[direction])}
                options={syncIntervals.map((interval) => ({ value: String(interval), label: interval === 0 ? "关闭" : "每 " + interval + " 小时" }))}
                change={(value) => {
                  const interval = syncIntervals.find((entry) => String(entry) === value);
                  if (interval !== undefined) automaticSync.update(direction, interval);
                }} />
            </div>)}
          <p className="sync-card-note">开启拉取后，Kavro 启动时也会检查。迁移已保存的 SSH 密码时，请在旧设备手动上传，再在新设备手动同步。</p>
          {automaticSync.busy ? <p className="sync-card-note" role="status">正在自动同步…</p>
            : automaticSync.status && <p className={automaticSync.status.error ? "inline-error" : "sync-card-note"} role="status">
              {new Date(automaticSync.status.time).toLocaleString()} · {automaticSync.status.text}</p>}
        </div>}
        {prepared?.direction !== "local" && confirmation}
        <details className="sync-advanced sync-card-body">
          <summary>使用现有仓库或令牌</summary>
          <div className="sync-form">
            <label>私有仓库<input value={repository} onChange={(event) => {
              explicitRepository.current = true;
              setRepository(event.target.value);
              setPrepared(undefined);
            }}
              placeholder="owner/repository" disabled={busy} /></label>
            <button type="button" className="pill" disabled={busy} onClick={() => setMethod(method === "token" ? "device" : "token")}>
              {method === "token" ? "收起仓库令牌" : "使用仓库令牌"}
            </button>
            {method === "token" && <>
              <SecretField key="token" label="仓库令牌" value={token} disabled={busy}
                placeholder="需要 Contents 读写权限" change={(value) => {
                  if (!tokenNeedsSetup && !explicitRepository.current) setRepository("");
                  setTokenNeedsSetup(true);
                  setAccess(value);
                }} />
              <div className="sync-method">
                <button type="button" className="pill" disabled={busy || !token.trim()} onClick={() => {
                  void setupRepository(token.trim());
                }}>记住令牌</button>
                {savedAccount && <button type="button" className="pill" disabled={busy} onClick={() => void signOut()}>清除令牌</button>}
              </div>
            </>}
          </div>
        </details>
        {!localStatus && feedback && <div className="sync-card-note">{feedback}
          {passwordRetry && enabled && <button type="button" className="pill" disabled={busy}
            onClick={() => void (passwordRetry === "upload" ? prepare("upload", { authorizePasswords: true }) : retryPasswords(passwordRetry))}>
            {passwordRetry === "upload" ? "授权并重试上传" : "授权并重试写入密码"}
          </button>}
        </div>}
      </>}
    </SyncCard>

    <SyncCard title="本地加密备份" icon={<HardDrive size={16} />} description="将加密配置导出到本机，或从备份恢复。"
      action={<div className="sync-method">
        <button type="button" className="pill" disabled={busy || Boolean(device) || !confirmed} onClick={() => void localBackup(true)}>导出备份</button>
        <button type="button" className="pill" disabled={busy || Boolean(device)} onClick={() => beginRecovery("local")}>导入备份</button>
      </div>}>
      {prepared?.direction === "local" && confirmation}
      {!confirmed && <p className="sync-card-note">导出备份前需确认加密口令。</p>}
      {localStatus && feedback && <div className="sync-card-note">{feedback}</div>}
    </SyncCard>
    <SyncCard title="导入三方配置" icon={<Import size={16} />} description="迁移 OpenSSH、MobaXterm、Xshell 和 FinalShell 的 SSH 会话。"
      action={<button type="button" className="pill" onClick={openImport}>导入</button>} />
  </div>;
}
