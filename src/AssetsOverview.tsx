import { Plug, Plus, Server } from "lucide-react";
import { rootGroup } from "./data";
import type { Host } from "./data";
import { FolderIcon } from "./ui";

export function AssetsOverview({ hosts, folders, connect, add }: {
  hosts: Host[]; folders: string[]; connect: (host: Host) => void; add: () => void;
}) {
  const groups = new Map(folders.map((name) => [name, [] as Host[]]));
  for (const host of hosts) {
    const entries = groups.get(host.group) ?? [];
    entries.push(host);
    groups.set(host.group, entries);
  }
  return <section className="assets-overview" aria-label="我的资产">
    <header><h2>我的资产</h2><button type="button" className="pill primary" onClick={add}><Plus size={14} />新建 SSH 连接</button></header>
    {!groups.size && <div className="inline-empty"><Server size={23} /><span>暂无 SSH 主机</span></div>}
    {Array.from(groups, ([group, entries]) => <section className="overview-group" key={group}>
      <h3>{group !== rootGroup && <FolderIcon />}{group}<small>{entries.length}</small></h3>
      <div className="overview-grid" hidden={!entries.length}>{entries.map((host) => <button type="button" key={host.id} className="overview-host" onClick={() => connect(host)}>
        <Server size={16} /><span><strong>{host.name}</strong><small className="mono">{host.username}@{host.hostname}:{host.port}</small></span>
        <span className="overview-connect"><Plug size={14} />连接</span>
      </button>)}</div>
      {!entries.length && <p className="muted">暂无主机</p>}
    </section>)}
  </section>;
}
