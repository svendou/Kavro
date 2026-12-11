import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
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

function ReleaseNotes({ body }: { body: string }) {
  const entries = body.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  return <ul className="current-notes">
    {entries.map((line, index) => <li key={index}>{line.replace(/^[-*]\s+/, "").replaceAll(String.fromCharCode(96), "")}</li>)}
  </ul>;
}

export function AboutKavro({ updates, connected }: { updates: UpdateState; connected: boolean }) {
  const [platform, setPlatform] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const next = updates.available;
  const version = versionLabel(updates.version);
  useEffect(() => {
    if (!hasDesktop) return;
    void request<[string, string]>("runtime_platform").then(([os, arch]) => {
      const system = ({ windows: "Windows", linux: "Linux", macos: "macOS" } as Record<string, string>)[os] ?? os;
      setPlatform(system + " " + (arch === "x86_64" ? "x64" : arch === "aarch64" ? "ARM64" : arch));
    }).catch(() => undefined);
  }, []);
  async function copyDiagnostics() {
    try {
      await writeText(["Kavro " + version, platform].filter(Boolean).join("\n"));
      setCopyStatus("诊断信息已复制");
    } catch (error) {
      setCopyStatus(message(error));
    }
  }
  const updateAction = updates.ready ? { text: "重启更新", run: updates.install }
    : updates.installable && !updates.installFailed ? { text: "更新", run: updates.downloadAvailable }
      : { text: updates.installer ? "下载 " + updates.installer.kind : "完整发布页 ↗", run: () => updates.openRelease(updates.installer?.url) };

  return <div className="about-kavro">
    <section className="about-hero">
      <img src="/kavro.png" alt="" width={52} height={52} />
      <div className="about-brand">
        <h2 id="settings-page-title">关于 Kavro{version && <span className="mono about-version">{version}</span>}</h2>
        {platform && <span className="muted mono">{platform}</span>}
      </div>
      <div className="about-check">
        <button type="button" className={"pill primary" + (updates.notice === "latest" && !updates.checking ? " about-latest" : "")}
          aria-label="检查更新" disabled={!hasDesktop || updates.pending} onClick={() => void updates.checkForUpdate()}>
          <span aria-live="polite">{updates.checking ? "正在检查…" : updates.notice === "latest" ? "✓ 已是最新版本" : "检查更新"}</span>
        </button>
      </div>
    </section>
    {updates.notice && updates.notice !== "latest" && <section className="about-note-card" aria-label="更新状态">
      {updates.notice === "available" && next && <h3>发现新版本 <span className="mono">{versionLabel(next.version)}</span></h3>}
      <UpdateStatus updates={updates} connected={connected} />
      {updates.notice === "available" && next && <>
        {next.body && <ReleaseNotes body={next.body} />}
        <div className="about-actions">
          <button type="button" className="pill" onClick={updates.closeNotice}>{updates.pending ? "收起" : "稍后"}</button>
          <button type="button" className="pill primary" disabled={updates.pending} onClick={() => void updateAction.run()}>{updateAction.text}</button>
        </div>
      </>}
    </section>}
    {updates.notice !== "available" && next && <button type="button" className="pill about-available" onClick={updates.showAvailable}>
      {updates.ready ? "更新已就绪" : "有新版本"} <span className="mono">{versionLabel(next.version)}</span>
    </button>}
    <section className="about-note-card" aria-label="当前版本更新日志">
      <header><h3>当前版本改动</h3>
        <button type="button" className="text-action" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>完整发布页 ↗</button>
      </header>
      <ReleaseNotes body={notes} />
    </section>
    <footer className="about-links">
      <button type="button" className="text-action" disabled={!hasDesktop} onClick={() => void copyDiagnostics()}>复制诊断信息</button>
      <button type="button" className="text-action" disabled={!hasDesktop} onClick={() => void updates.openRelease("https://github.com/svendou/Kavro/issues")}>反馈问题 ↗</button>
      <button type="button" className="text-action" disabled={!hasDesktop} onClick={() => void updates.openRelease("https://github.com/svendou/Kavro")}>源代码 ↗</button>
      <span className="muted">© Kavro</span>
      {copyStatus && <span role="status" className="muted about-copy-status">{copyStatus}</span>}
    </footer>
  </div>;
}

export function UpdateNotice({ updates }: { updates: UpdateState }) {
  if (updates.notice !== "check-error" && updates.notice !== "release-error") return null;
  return <div className="toast" role="status">{updates.status}
    <button type="button" className="text-action" onClick={updates.closeNotice}>关闭</button>
  </div>;
}
