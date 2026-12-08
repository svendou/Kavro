import { FileUp, Github, Plug, Plus, Server, Zap } from "lucide-react";
import { rootGroup } from "./data";
import type { Host } from "./data";
import { FolderIcon } from "./ui";

export function AssetsOverview({ hosts, folders, connect, add, openSync, openCommands, openImport, connected }: {
  hosts: Host[]; folders: string[]; connected: ReadonlySet<string>; connect: (host: Host) => void; add: (group?: string) => void;
  openSync: () => void; openCommands: () => void; openImport: () => void;
}) {
  const groups = new Map<string, Host[]>([[rootGroup, []]]);
  for (const folder of folders) groups.set(folder, []);
  for (const host of hosts) {
    const entries = groups.get(host.group) ?? [];
    entries.push(host);
    groups.set(host.group, entries);
  }
  if (!hosts.length && !folders.length) return <section className="assets-overview welcome" aria-label="快速开始">
    <h2>快速开始</h2>
    <div className="welcome-actions">
      <button type="button" onClick={() => add()}><Server size={20} /><strong>新建 SSH 连接</strong><span>使用密码或 SSH 私钥连接服务器</span></button>
      <button type="button" onClick={openImport}><FileUp size={20} /><strong>导入 SSH 配置</strong><span>预览并导入本机 OpenSSH 主机</span></button>
      <button type="button" onClick={openSync}><Github size={20} /><strong>从 GitHub 恢复</strong><span>恢复加密备份的资产、设置和指令</span></button>
      <button type="button" onClick={openCommands}><Zap size={20} /><strong>管理快捷指令</strong><span>保存命令、脚本和可填写的参数</span></button>
    </div>
  </section>;

  return <section className="assets-overview" aria-label="我的资产">
    <header><h2>我的资产</h2><div className="panel-actions"><button type="button" className="pill" onClick={openImport}><FileUp size={14} />导入配置</button><button type="button" className="pill primary" onClick={() => add()}><Plus size={14} />新建 SSH 连接</button></div></header>
    {Array.from(groups, ([group, entries]) => (group !== rootGroup || entries.length > 0) && <section className="overview-group" key={group}>
      {group !== rootGroup && <h3><FolderIcon />{group}<small>{entries.length}</small></h3>}
      <div className="overview-grid" hidden={!entries.length}>{entries.map((host) => <button type="button" key={host.id} className="overview-host" onClick={() => connect(host)}>
        <Server size={16} /><span><strong>{host.name}</strong><small className="mono">{host.username}@{host.hostname}:{host.port}</small></span>
        <span className="overview-connect">{connected.has(host.id) ? <><i className="status-dot connected" />已连接</> : <><Plug size={14} />连接</>}</span>
      </button>)}</div>
      {!entries.length && <button type="button" className="pill group-add" onClick={() => add(group)}><Plus size={14} />在此文件夹添加主机</button>}
    </section>)}
  </section>;
}
