import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { bytes, hasDesktop, message, request } from "./data";
import { finishConfigWrites } from "./settings";
import { Modal } from "./ui";

const releases = "https://github.com/svendou/Kavro/releases/latest";

export function useUpdates(automatic: boolean, policy: "download" | "notify" | "off", proxy: string) {
  const [version, setVersion] = useState("");
  const [available, setAvailable] = useState<Update>();
  const [ready, setReady] = useState(false);
  const [installFailed, setInstallFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [installable, setInstallable] = useState(false);
  const [installer, setInstaller] = useState<{ kind: string; url: string }>();
  const [status, setStatus] = useState("");
  const [notice, setNotice] = useState<"latest" | "available" | "check-error" | "release-error">();
  const [progress, setProgress] = useState<{ received: number; total?: number }>();
  const busy = useRef(false);
  const resource = useRef<Update | undefined>(undefined);
  const resourceProxy = useRef(proxy);
  const downloaded = useRef<Update | undefined>(undefined);

  async function download(next: Update) {
    setStatus("正在下载更新…");
    setProgress({ received: 0 });
    await next.download((event) => {
      if (event.event === "Started") setProgress({ received: 0, total: event.data.contentLength });
      if (event.event === "Progress") {
        const { chunkLength } = event.data;
        setProgress((prior) => prior ? { ...prior, received: prior.received + chunkLength } : prior);
      }
    }, { timeout: 120000 });
    downloaded.current = next;
    setReady(true);
    setStatus("更新已就绪");
  }

  async function downloadAvailable() {
    if (!available || busy.current || ready) return;
    if (resourceProxy.current !== proxy) {
      await checkForUpdate(false, true);
      return;
    }
    busy.current = true;
    setPending(true);
    try { await download(available); }
    catch (error) { setStatus("下载失败 · " + message(error)); }
    finally { busy.current = false; setPending(false); setProgress(undefined); }
  }

  async function checkForUpdate(manual = true, downloadNow = false) {
    if (!hasDesktop || busy.current) return;
    busy.current = true;
    setPending(true);
    if (manual) setChecking(true);
    try {
      const next = await check({ timeout: 15000, proxy: proxy || undefined });
      if (next && downloaded.current && next.version === downloaded.current.version) {
        await next.close().catch(() => undefined);
        setStatus("更新已就绪");
        if (manual) setNotice("available");
        return;
      }
      await resource.current?.close().catch(() => undefined);
      downloaded.current = undefined;
      resource.current = next ?? undefined;
      resourceProxy.current = proxy;
      setAvailable(next ?? undefined);
      setInstaller(undefined);
      setReady(false);
      setInstallFailed(false);
      if (!next) {
        setStatus("");
        if (manual) setNotice("latest");
      } else {
        const supported = await request<boolean>("can_install_update");
        setInstallable(supported);
        if (!supported) {
          const kind = await request<string | null>("linux_install_package");
          const linuxInstallers = next.rawJson.linux_installers as Record<string, unknown> | undefined;
          const url = kind ? linuxInstallers?.[kind] : undefined;
          if (kind && typeof url === "string" && url.startsWith("https://github.com/svendou/Kavro/releases/download/")) {
            setInstaller({ kind: kind.split("-")[0].toUpperCase(), url });
            setStatus("请选择对应的安装包更新。");
          } else {
            setStatus("请在发布页选择对应安装包。");
          }
        } else if (downloadNow || (!manual && policy === "download")) await download(next);
        else setStatus("");
        if (manual) setNotice("available");
      }
    } catch (error) {
      setStatus(manual || resource.current ? (manual ? "检查更新失败 · " : "更新检查或下载失败 · ") + message(error) : "");
      if (manual) setNotice("check-error");
    } finally {
      setChecking(false);
      busy.current = false;
      setPending(false);
      setProgress(undefined);
    }
  }

  useEffect(() => {
    if (!hasDesktop) return;
    void getVersion().then(setVersion).catch(() => undefined);
    if (!automatic || policy === "off") return;
    const first = setTimeout(() => void checkForUpdate(false), 3000);
    const repeat = setInterval(() => void checkForUpdate(false), 4 * 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(repeat); };
  }, [automatic, policy, proxy]);

  async function install() {
    const next = downloaded.current;
    if (!next || busy.current) return;
    busy.current = true;
    setPending(true);
    setStatus("正在安装更新…");
    try {
      await finishConfigWrites();
      await next.install();
      await relaunch();
    } catch (error) {
      downloaded.current = undefined;
      setReady(false);
      setInstallFailed(true);
      setStatus("更新失败 · " + message(error) + "。也可以通过发布页重新下载安装包。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function showAvailable() {
    if (available) setNotice("available");
  }
  function closeNotice() { setNotice(undefined); }
  async function openRelease(url = releases) {
    try {
      await openUrl(url);
    } catch (error) {
      setStatus("无法打开链接 · " + message(error));
      setNotice((current) => current ?? "release-error");
    }
  }
  return { version, available, ready, pending, checking, status, progress, installable, installFailed, installer, checkForUpdate, downloadAvailable, install, openRelease, notice, showAvailable, closeNotice };
}

export type UpdateState = ReturnType<typeof useUpdates>;
const versionLabel = (value: string) => value ? "v" + value.replace(/^v/i, "") : "";

function UpdateStatus({ updates, connected }: { updates: UpdateState; connected: boolean }) {
  const progress = updates.progress;
  const percent = progress?.total ? Math.min(100, Math.floor(progress.received * 100 / progress.total)) : undefined;
  return <>
    {updates.status && <p role="status">{updates.status}</p>}
    {progress && <div className="update-progress">
      <progress aria-label="更新下载进度" max={100} value={percent} />
      <div><span>{bytes(progress.received)}{progress.total ? " / " + bytes(progress.total) : ""}</span>
        {percent !== undefined && <strong>{percent}%</strong>}</div>
    </div>}
    {updates.ready && connected && <p className="muted">重启会结束当前 SSH 会话。</p>}
  </>;
}

export function AboutUpdateActions({ updates }: { updates: UpdateState }) {
  return <div className="about-update-actions">
    <button type="button" className="pill" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>发布页</button>
    <button type="button" className="pill" disabled={!hasDesktop || updates.pending}
      onClick={() => void updates.checkForUpdate()}>{updates.checking ? "正在检查…" : "检查更新"}</button>
  </div>;
}

export function CurrentVersion({ version }: { version: string }) {
  return <div className="update-versions"><strong>当前版本 {versionLabel(version)}</strong></div>;
}

export function UpdateNotice({ updates, connected }: { updates: UpdateState; connected: boolean }) {
  const { available, notice, pending, ready, installer, installable, installFailed } = updates;
  if (!notice) return null;
  const next = notice === "available" ? available : undefined;
  if (notice === "available" && !next) return null;
  const entries = next?.body?.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")) ?? [];
  const dismiss = updates.closeNotice;
  let action = { label: "确定", run: dismiss };
  if (next) {
    if (ready) action = { label: "重启更新", run: () => void updates.install() };
    else if (installable && !installFailed) action = { label: "更新", run: () => void updates.downloadAvailable() };
    else if (installer) action = { label: "下载 " + installer.kind, run: () => void updates.openRelease(installer.url) };
    else action = { label: "发布页", run: () => void updates.openRelease() };
  }

  return <Modal title={next ? "发现新版本" : notice === "release-error" ? "无法打开发布页" : "检查更新"} dismiss={dismiss}>
    <div className="dialog-content update-notice">
      {notice === "latest" && <p>当前已是最新版本 {versionLabel(updates.version)}。</p>}
      {next && <p><strong>{versionLabel(updates.version)} → {versionLabel(next.version)}</strong></p>}
      {notice !== "latest" && <UpdateStatus updates={updates} connected={connected} />}
      {next && (entries.length ? <ul className="current-notes" aria-label="新版改动" tabIndex={0}>
        {entries.map((line, index) => <li key={index}>{line.replace(/^[-*]\s+/, "").replaceAll(String.fromCharCode(96), "")}</li>)}
      </ul> : <p className="muted">发布页提供新版改动。</p>)}
    </div>
    <footer className="dialog-actions">
      <span className="spacer" />
      {(next && installer || notice === "check-error") && <button type="button" className="pill" disabled={pending}
        onClick={() => void updates.openRelease()}>发布页</button>}
      {next && <button type="button" className="pill" onClick={dismiss} data-modal-focus>{pending ? "关闭" : "取消"}</button>}
      <button type="button" className="pill primary" disabled={Boolean(next && pending)} onClick={action.run}
        data-modal-focus={!next || undefined}>{action.label}</button>
    </footer>
  </Modal>;
}
