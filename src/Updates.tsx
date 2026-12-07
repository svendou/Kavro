import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { hasDesktop, message, request } from "./data";
import { finishConfigWrites } from "./settings";

const releases = "https://github.com/svendou/Kavro/releases/latest";

export function useUpdates(automatic: boolean) {
  const [version, setVersion] = useState("");
  const [available, setAvailable] = useState<Update>();
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [installable, setInstallable] = useState(true);
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  const resource = useRef<Update | undefined>(undefined);
  const downloaded = useRef<Update | undefined>(undefined);

  async function checkForUpdate(manual = true) {
    if (!hasDesktop || busy.current) return;
    busy.current = true;
    setPending(true);
    if (manual) setStatus("正在检查…");
    try {
      const next = await check({ timeout: 15000 });
      if (next && downloaded.current && next.version === downloaded.current.version) {
        await next.close().catch(() => undefined);
        setStatus("更新已就绪");
        return;
      }
      await resource.current?.close().catch(() => undefined);
      downloaded.current = undefined;
      resource.current = next ?? undefined;
      setAvailable(next ?? undefined);
      setReady(false);
      if (!next) {
        setStatus(manual ? "当前已是最新版本" : "");
      } else if (await request<boolean>("can_install_update")) {
        setStatus("正在后台下载更新…");
        await next.download(undefined, { timeout: 120000 });
        downloaded.current = next;
        setReady(true);
        setStatus("更新已就绪");
      } else {
        setStatus("可从发布页获取新版本");
      }
    } catch (error) {
      setStatus(manual || resource.current ? "更新检查或下载失败 · " + message(error) : "");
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
      setStatus("更新失败 · " + message(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function openRelease() {
    try { await openUrl(releases); } catch (error) { setStatus(message(error)); }
  }
  async function openConfig() {
    try { await request("reveal_config"); } catch (error) { setStatus(message(error)); }
  }
  return { version, available, ready, pending, status, installable, checkForUpdate, install, openRelease, openConfig };
}

export function Updates({ updates, connected }: { updates: ReturnType<typeof useUpdates>; connected: boolean }) {
  return <>
    <div className="dialog-content updates">
      <p>Kavro {updates.version && "v" + updates.version}</p>
      {updates.available && <><strong>v{updates.available.version}</strong>
        {updates.available.body && <pre>{updates.available.body}</pre>}
        {updates.ready && connected && <p className="muted">重启会结束当前 SSH 会话。</p>}
        {!updates.installable && <p className="muted">请在发布页选择对应安装包。</p>}</>}
      {updates.status && <p role="status">{updates.status}</p>}
    </div>
    <footer className="dialog-actions">
      <button className="pill" disabled={!hasDesktop} onClick={() => void updates.openConfig()}>配置文件</button>
      <span className="spacer" />
      <button className="pill" disabled={!hasDesktop} onClick={() => void updates.openRelease()}>发布页</button>
      <button className="pill" disabled={!hasDesktop || updates.pending} onClick={() => void updates.checkForUpdate()}>检查更新</button>
      {updates.ready && <button className="pill primary" disabled={updates.pending} onClick={() => void updates.install()}>重启更新</button>}
    </footer>
  </>;
}
