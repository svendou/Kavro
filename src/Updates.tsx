import { useEffect, useId, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { bytes, hasDesktop, message, request } from "./data";
import { finishConfigWrites } from "./settings";
import { Modal } from "./ui";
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
  const [notice, setNotice] = useState<"latest" | "available" | "automatic-available" | "check-error" | "release-error">();
  const [progress, setProgress] = useState<{ received: number; total?: number }>();
  const busy = useRef(false);
  const resource = useRef<Update | undefined>(undefined);
  const announcedVersion = useRef<string | undefined>(undefined);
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
        } else setStatus("");
        if (manual || (!downloadNow && announcedVersion.current !== next.version)) {
          announcedVersion.current = next.version;
          setNotice(manual ? "available" : "automatic-available");
        }
        if (supported && (downloadNow || (!manual && policy === "download"))) await download(next);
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

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

function ReleaseNotes({ body }: { body: string }) {
  const entries = body.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  return <ul className="current-notes">
    {entries.map((line, index) => <li key={index}>{renderInlineMarkdown(line.replace(/^[-*]\s+/, ""))}</li>)}
  </ul>;
}

export function AboutKavro({ updates }: { updates: UpdateState }) {
  const [platform, setPlatform] = useState("");
  const next = updates.available;
  const version = versionLabel(updates.version);
  useEffect(() => {
    if (!hasDesktop) return;
    void request<[string, string]>("runtime_platform").then(([os, arch]) => {
      const system = ({ windows: "Windows", linux: "Linux", macos: "macOS" } as Record<string, string>)[os] ?? os;
      setPlatform(system + " " + (arch === "x86_64" ? "x64" : arch === "aarch64" ? "ARM64" : arch));
    }).catch(() => undefined);
  }, []);
  return <div className="about-kavro">
    <section className="about-hero">
      <img src="/kavro.png" alt="" width={52} height={52} />
      <div className="about-brand">
        <h2 id="settings-page-title">关于 Kavro{version && <span className="mono about-version">{version}</span>}</h2>
        {platform && <span className="muted mono">{platform}</span>}
      </div>
      <div className="about-check">
        <button type="button" className="pill primary" aria-label="检查更新"
          disabled={!hasDesktop || updates.pending} onClick={() => void updates.checkForUpdate()}>
          {updates.checking ? "正在检查…" : "检查更新"}
        </button>
      </div>
    </section>
    {next && <button type="button" className="pill about-available" onClick={updates.showAvailable}>
      {updates.ready ? "更新已就绪" : "有新版本"} <span className="mono">{versionLabel(next.version)}</span>
    </button>}
    <section className="about-note-card" aria-label="当前版本更新日志">
      <header><h3>当前版本改动</h3>
        <button type="button" className="text-action" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>完整发布页 ↗</button>
      </header>
      <ReleaseNotes body={notes} />
    </section>
    <footer className="about-links">
      <span className="muted">© Kavro</span>
    </footer>
  </div>;
}

export function UpdateNotice({ updates, connected }: { updates: UpdateState; connected: boolean }) {
  const titleId = useId();
  const [dragPos, setDragPos] = useState<{ x: number; y: number }>();
  const dragStart = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const notice = updates.notice;
  useEffect(() => {
    if (!notice) setDragPos(undefined);
  }, [notice]);
  if (!notice) return null;
  const passive = notice === "automatic-available";
  const available = notice === "available" || passive;
  const next = available ? updates.available : undefined;
  if (available && !next) return null;
  const latest = notice === "latest";
  const title = next ? "发现新版本 " + versionLabel(next.version)
    : latest ? "当前已是最新版本" : notice === "check-error" ? "检查更新失败" : "无法打开发布页";
  const action = updates.ready ? { text: "重启更新", run: updates.install }
    : updates.installable && !updates.installFailed ? { text: "更新", run: updates.downloadAvailable }
      : { text: updates.installer ? "下载 " + updates.installer.kind : "完整发布页", run: () => updates.openRelease(updates.installer?.url) };
  const content = <>
    <div className="dialog-content update-details">
      {latest ? <p>当前版本 <span className="mono">{versionLabel(updates.version)}</span></p>
        : <UpdateStatus updates={updates} connected={Boolean(next) && connected} />}
      {next?.body && <ReleaseNotes body={next.body} />}
    </div>
    <footer className="dialog-actions">
      <button type="button" className={next ? "pill" : "pill primary"} data-modal-focus onClick={updates.closeNotice}>
        {next ? updates.pending ? "收起" : "稍后" : "确定"}
      </button>
      {next && <button type="button" className="pill primary" disabled={updates.pending}
        onClick={() => void action.run()}>{action.text}</button>}
    </footer>
  </>;
  if (passive) return <section
    className="modal medium update-announcement"
    role="dialog"
    aria-labelledby={titleId}
    style={dragPos ? { transform: `translate(${dragPos.x}px, ${dragPos.y}px)` } : undefined}
  >
    <header
      className="panel-header"
      style={{ cursor: "move", userSelect: "none" }}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        const cur = dragPos ?? { x: 0, y: 0 };
        dragStart.current = { px: e.clientX, py: e.clientY, ox: cur.x, oy: cur.y };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const s = dragStart.current;
        if (!s) return;
        const maxX = Math.max(0, window.innerWidth - 120);
        const maxY = Math.max(0, window.innerHeight - 60);
        const x = Math.min(maxX, Math.max(-maxX, s.ox + (e.clientX - s.px)));
        const y = Math.min(maxY, Math.max(-maxY, s.oy + (e.clientY - s.py)));
        setDragPos({ x, y });
      }}
      onPointerUp={(e) => {
        dragStart.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={(e) => {
        dragStart.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
    ><h2 id={titleId} role="status">{title}</h2></header>
    {content}
  </section>;
  return <Modal title={title} size="medium" movable dismiss={updates.closeNotice}>{content}</Modal>;
}
