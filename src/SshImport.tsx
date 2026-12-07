import { useEffect, useRef, useState } from "react";
import { id, message, request, rootGroup } from "./data";
import type { Host } from "./data";
import type { Preferences } from "./preferences";
import { Modal } from "./ui";

type Candidate = { name: string; hostname: string; port?: number; username?: string; keyFile?: string; needsProxy: boolean };
type Preview = { hosts: Candidate[]; extended: boolean };

export function SshImport({ existing, ssh, close, save }: {
  existing: Host[]; ssh: Preferences["ssh"]; close: () => void; save: (hosts: Host[]) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const revision = useRef(0);
  const host = (candidate: Candidate) => ({ ...candidate, port: candidate.port ?? 22, username: candidate.username ?? ssh.username });
  const duplicate = (candidate: Candidate) => {
    const row = host(candidate);
    return existing.some((entry) => entry.name === row.name && entry.hostname === row.hostname
      && entry.port === row.port && entry.username === row.username);
  };
  async function inspect(path?: string) {
    const token = ++revision.current;
    setLoading(true);
    setError("");
    setPreview(undefined);
    setSelected([]);
    try {
      const result = await request<Preview>("inspect_ssh_config", { path });
      if (revision.current === token) {
        setPreview(result);
        setSelected(result.hosts.filter((row) => !row.needsProxy && !duplicate(row)).map((row) => row.name));
      }
    } catch (failure) {
      if (revision.current === token) setError(message(failure));
    } finally {
      if (revision.current === token) setLoading(false);
    }
  }
  useEffect(() => { void inspect(); return () => { revision.current += 1; }; }, []);
  async function browse() {
    try {
      const path = await request<string | null>("pick_local_path", { directory: false });
      if (path) await inspect(path);
    } catch (failure) { setError(message(failure)); }
  }
  return <Modal title="导入 OpenSSH 主机" size="medium" dismiss={close}>
    <div className="dialog-content">
      <p>选择要从配置文件添加到资产列表的主机。</p>
      {loading && <p role="status" className="muted">正在读取配置文件…</p>}
      {error && <p role="alert" className="inline-error">{error}</p>}
      {preview?.extended && <p className="muted">本次预览只读取主配置中的 Host 条目，请核对包含 Include 或 Match 的主机。</p>}
      {preview && !preview.hosts.length && <p className="muted">配置文件没有具名 Host。</p>}
      {preview && <div className="ssh-import-list">
        {preview.hosts.map((row) => {
          const item = host(row);
          const reason = row.needsProxy ? "需要跳板机或自定义代理" : duplicate(row) ? "已存在" : "";
          return <label className="ssh-import-row" key={row.name}>
            <input type="checkbox" disabled={Boolean(reason)} checked={!reason && selected.includes(row.name)}
              onChange={(event) => setSelected(event.target.checked ? [...selected, row.name] : selected.filter((name) => name !== row.name))} />
            <span><strong>{row.name}</strong><small className="mono muted">{item.username}@{item.hostname}:{item.port}</small></span>
            {reason && <small className="muted">{reason}</small>}
          </label>;
        })}
      </div>}
    </div>
    <footer className="dialog-actions">
      <button type="button" className="pill" onClick={() => void browse()}>选择其他文件</button>
      <span className="spacer" />
      <button type="button" className="pill" onClick={close}>取消</button>
      <button type="button" className="pill primary" disabled={loading || !selected.length} onClick={() => {
        const rows = (preview?.hosts ?? []).filter((row) => !row.needsProxy && !duplicate(row) && selected.includes(row.name));
        if (rows.length) save(rows.map(({ name, hostname, port, username, keyFile }) =>
          ({ id: id(), name, hostname, port: port ?? 22, username: username ?? ssh.username, keyFile, group: rootGroup })));
      }}>导入 {selected.length} 台主机</button>
    </footer>
  </Modal>;
}
