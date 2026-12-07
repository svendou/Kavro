import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { hasDesktop, message, request } from "./data";

const releases = "https://github.com/svendou/Kavro/releases/latest";

export function useUpdates(automatic: boolean) {
  const [version, setVersion] = useState("");
  const [available, setAvailable] = useState<Update>();
  const [pending, setPending] = useState(false);
  const [installable, setInstallable] = useState(true);
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  const resource = useRef<Update | undefined>(undefined);

  async function checkForUpdate(manual = true) {
    if (!hasDesktop || busy.current) return;
    busy.current = true;
    setPending(true);
    if (manual) setStatus("正在检查…");
    try {
      const next = await check({ timeout: 15000 });
      await resource.current?.close().catch(() => undefined);
      resource.current = next ?? undefined;
      setAvailable(next ?? undefined);
      setStatus(next ? "" : "当前已是最新版本");
    } catch (error) {
      setStatus(manual ? "检查更新失败 · " + message(error) : "");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  useEffect(() => {
    if (!hasDesktop) return;
    void getVersion().then(setVersion).catch(() => undefined);
    void request<boolean>("can_install_update").then(setInstallable).catch(() => setInstallable(false));
    if (!automatic) return;
    const first = setTimeout(() => void checkForUpdate(false), 3000);
    const repeat = setInterval(() => void checkForUpdate(false), 4 * 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(repeat); };
  }, [automatic]);

  async function install() {
    if (!available || busy.current) return;
    busy.current = true;
    setPending(true);
    let downloaded = 0;
    let total = 0;
    try {
      setStatus("正在下载更新…");
      await available.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total) setStatus("正在下载更新 · " + Math.min(100, Math.floor(downloaded / total * 100)) + "%");
        }
        if (event.event === "Finished") setStatus("正在验证并安装更新…");
      });
      await relaunch();
    } catch (error) {
      setStatus("更新失败 · " + message(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function openRelease() {
    try { await openUrl(releases); } catch (error) { setStatus(message(error)); }
  }
  return { version, available, pending, status, installable, checkForUpdate, install, openRelease };
}

export function Updates({ updates }: { updates: ReturnType<typeof useUpdates> }) {
  return <>
    <div className="dialog-content updates">
      <p>Kavro {updates.version && "v" + updates.version}</p>
      {updates.available && <><strong>可更新至 v{updates.available.version}</strong>
        {updates.available.body && <pre>{updates.available.body}</pre>}
        <p className="muted">{updates.installable ? "安装完成后将重启 Kavro。" : "请前往发布页下载安装包。"}</p></>}
      {updates.status && <p role="status">{updates.status}</p>}
    </div>
    <footer className="dialog-actions">
      <button className="pill" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>发布页</button>
      <button className="pill" disabled={!hasDesktop || updates.pending} onClick={() => void updates.checkForUpdate()}>检查更新</button>
      {updates.available && updates.installable && <button className="pill primary" disabled={updates.pending} onClick={() => void updates.install()}>下载并安装</button>}
    </footer>
  </>;
}
