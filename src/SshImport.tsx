import { useEffect, useRef, useState } from "react";
import { id, message, request, rootGroup } from "./data";
import type { Host } from "./data";
import type { Preferences } from "./preferences";
import { Modal } from "./ui";
import { resolveImportedJumpHosts } from "./sshJump";

type Candidate = {
  name: string; hostname: string; port?: number; username?: string; keyFile?: string; needsProxy: boolean;
  proxyJump?: string; group?: string; note?: string; needsKey: boolean;
};
type Preview = { hosts: Candidate[]; extended: boolean; source: string; skipped: number };

export function SshImport({ existing, ssh, external, close, save }: {
  existing: Host[]; ssh: Preferences["ssh"]; external: boolean; close: () => void; save: (hosts: Host[]) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!external);
  const revision = useRef(0);
  const host = (candidate: Candidate) => ({ ...candidate, port: candidate.port ?? 22,
    username: candidate.username ?? ssh.username, group: candidate.group || rootGroup });
  const profileKey = ({ name, hostname, port, username, group }: ReturnType<typeof host> | Host) =>
    JSON.stringify([name, hostname.toLowerCase(), port, username, group]);
  const existingKeys = new Set(existing.map(profileKey));
  async function inspect(path?: string) {
    const token = ++revision.current;
    setLoading(true);
    setError("");
    setPreview(undefined);
    setSelected([]);
    try {
      const result = await request<Preview>("inspect_ssh_config", { path });
      if (revision.current === token) {
        const seen = new Set<string>();
        const uniqueHosts = result.hosts.filter((row) => {
          const key = profileKey(host(row));
          if (seen.has(key)) return false;
          if (!row.needsProxy) seen.add(key);
          return true;
        });
        setPreview({ ...result, hosts: uniqueHosts });
        setSelected(uniqueHosts.flatMap((row, index) => !row.needsProxy && !existingKeys.has(profileKey(host(row))) ? [index] : []));
      }
    } catch (failure) {
      if (revision.current === token) setError(message(failure));
    } finally {
      if (revision.current === token) setLoading(false);
    }
  }
  useEffect(() => {
    if (!external) void inspect();
    return () => { revision.current += 1; };
  }, [external]);
  async function browse() {
    try {
      const path = await request<string | null>("pick_local_path", { directory: false });
      if (path) await inspect(path);
    } catch (failure) { setError(message(failure)); }
  }
  const selectedRows = (preview?.hosts ?? []).filter((row, index) => !row.needsProxy && !existingKeys.has(profileKey(host(row))) && selected.includes(index));
  return <Modal title={external ? "导入三方配置" : "导入 SSH 配置"} size="medium" dismiss={close}>
    <div className="dialog-content">
      {external && !preview && !loading && <p>支持 OpenSSH、MobaXterm、Xshell 和 FinalShell 的配置文件。</p>}
      {loading && <p role="status" className="muted">正在读取配置…</p>}
      {error && <p role="alert" className="inline-error">{error}</p>}
      {preview && <p>{preview.source === "OpenSSH" ? "选择要从配置文件添加到资产列表的主机。"
        : preview.source + " · " + preview.hosts.length + " 台 SSH 主机"}</p>}
      {preview?.extended && <p className="muted">本次预览只读取主配置中的 Host 条目，请核对包含 Include 或 Match 的主机。</p>}
      {Boolean(preview?.skipped) && <p className="muted">跳过 {preview?.skipped} 条非 SSH 或无法读取的会话。</p>}
      {preview && preview.source !== "OpenSSH" && !preview.hosts.length && <p className="muted">没有可导入的 SSH 会话。</p>}
      {preview && <div className="ssh-import-list">
        {preview.hosts.map((row, index) => {
          const item = host(row);
          const duplicate = existingKeys.has(profileKey(item));
          const blocked = row.needsProxy || duplicate;
          const reason = row.needsProxy ? "需要自定义代理命令" : duplicate ? "已存在" : row.needsKey ? "连接前请选择私钥" : "";
          return <label className="ssh-import-row" key={index}>
            <input type="checkbox" disabled={blocked} checked={!blocked && selected.includes(index)}
              onChange={(event) => setSelected(event.target.checked ? [...selected, index] : selected.filter((value) => value !== index))} />
            <span><strong>{row.name}</strong><small className="mono muted">
              {item.group === rootGroup ? "" : item.group + " · "}{item.username}@{item.hostname}:{item.port}</small>
              {row.note && <small className="muted" title={row.note}>{row.note}</small>}
              {row.proxyJump && <small className="muted" title={row.proxyJump}>跳板机 · {row.proxyJump}</small>}
              {row.keyFile && <small className="mono muted" title={row.keyFile}>私钥路径 · {row.keyFile}</small>}
            </span>
            {reason && <small className="muted">{reason}</small>}
          </label>;
        })}
      </div>}
    </div>
    <footer className="dialog-actions">
      <button type="button" className="pill" disabled={loading} onClick={() => void browse()}>{preview ? "选择其他文件" : "选择文件"}</button>
      <span className="spacer" />
      <button type="button" className="pill" onClick={close}>取消</button>
      <button type="button" className="pill primary" disabled={loading || !selectedRows.length} onClick={() => {
        if (selectedRows.length) {
          const draft = selectedRows.map((row) => {
            const { name, hostname, port, username, group, keyFile, note } = host(row);
            return { id: id(), name, hostname, port, username, group, keyFile, note, proxyJump: row.proxyJump };
          });
          save(resolveImportedJumpHosts(draft, existing));
        }
      }}>导入 {selectedRows.length} 台主机</button>
    </footer>
  </Modal>;
}
