import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { bytes, hasDesktop, message, request } from "./data";
import { finishConfigWrites } from "./settings";
import notes from "../RELEASE_NOTES.md?raw";

const releases = "https://github.com/svendou/Kavro/releases/latest";

export function useUpdates(automatic: boolean, policy: "download" | "notify" | "off", proxy: string) {
  const [version, setVersion] = useState("");
  const [available, setAvailable] = useState<Update>();
  const [ready, setReady] = useState(false);
  const [installFailed, setInstallFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [installable, setInstallable] = useState(true);
  const [installer, setInstaller] = useState<{ kind: string; url: string }>();
  const [status, setStatus] = useState("");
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
      await checkForUpdate(true, true);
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
    if (manual) setStatus("正在检查…");
    try {
      const next = await check({ timeout: 15000, proxy: proxy || undefined });
      if (next && downloaded.current && next.version === downloaded.current.version) {
        await next.close().catch(() => undefined);
        setStatus("更新已就绪");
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
        setStatus(manual ? "当前已是最新版本" : "");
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
        } else if (downloadNow || policy === "download") await download(next);
        else setStatus("有新版本可下载");
      }
    } catch (error) {
      setStatus(manual || resource.current ? "更新检查或下载失败 · " + message(error) : "");
    } finally {
      busy.current = false;
      setPending(false);
      setProgress(undefined);
    }
  }

  useEffect(() => {
    if (!hasDesktop) return;
    void getVersion().then(setVersion).catch(() => undefined);
    void request<boolean>("can_install_update").then(setInstallable).catch(() => setInstallable(false));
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
  async function openRelease(url = releases) {
    try { await openUrl(url); } catch (error) { setStatus(message(error)); }
  }
  return { version, available, ready, pending, status, progress, installable, installFailed, installer, checkForUpdate, downloadAvailable, install, openRelease };
}

type UpdateState = ReturnType<typeof useUpdates>;
const versionLabel = (value: string) => value ? "v" + value.replace(/^v/i, "") : "";

export function UpdateStatus({ updates, connected }: { updates: UpdateState; connected: boolean }) {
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

export function UpdateButtons({ updates, releaseLink }: { updates: UpdateState; releaseLink?: boolean }) {
  return <>
    {(releaseLink || (updates.available && !updates.installable && !updates.installer) || updates.installFailed) &&
      <button type="button" className="pill" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>发布页</button>}
    {updates.installer && <button type="button" className="pill primary" onClick={() => void updates.openRelease(updates.installer?.url)}>下载 {updates.installer.kind}</button>}
    <button type="button" className="pill" disabled={!hasDesktop || updates.pending} onClick={() => void updates.checkForUpdate()}>检查更新</button>
    {updates.available && updates.installable && !updates.installFailed && !updates.ready && !updates.progress && <button type="button" className="pill primary"
      disabled={updates.pending} onClick={() => void updates.downloadAvailable()}>下载更新</button>}
    {updates.ready && <button type="button" className="pill primary" disabled={updates.pending} onClick={() => void updates.install()}>重启更新</button>}
  </>;
}

export function Updates({ updates, connected }: { updates: UpdateState; connected: boolean }) {
  const [showCurrent, setShowCurrent] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [showCurrent, updates.available?.version]);
  const displayed = updates.available && !showCurrent ? updates.available.body ?? "" : notes;
  const entries = displayed.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  return <div className="update-dialog">
    <div ref={body} className="dialog-content updates">
      <div className="update-versions"><strong>当前版本 {versionLabel(updates.version)}</strong>
        {updates.available && <strong>可用版本 {versionLabel(updates.available.version)}</strong>}
      </div>
      <UpdateStatus updates={updates} connected={connected} />
      {updates.available && <div className="update-notes-tabs">
        <button type="button" className={!showCurrent ? "pill selected" : "pill"} aria-pressed={!showCurrent} onClick={() => setShowCurrent(false)}>新版改动</button>
        <button type="button" className={showCurrent ? "pill selected" : "pill"} aria-pressed={showCurrent} onClick={() => setShowCurrent(true)}>当前版本改动</button>
      </div>}
      {entries.length ? <ul className="current-notes">{entries.map((line, index) =>
        <li key={index}>{line.replace(/^[-*]\s+/, "").replaceAll("`", "")}</li>)}</ul> : <p className="muted">发布说明可在发布页查看。</p>}
    </div>
    <footer className="dialog-actions">
      <span className="spacer" />
      <UpdateButtons updates={updates} releaseLink />
    </footer>
  </div>;
}
