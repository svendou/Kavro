import type { WorkspaceTab, Host, Pane } from "./data";
import type { Split } from "./splits";

export function snapshot(tabs: WorkspaceTab[]) {
  return JSON.stringify(tabs.filter(t => !t.container).map(t => ({
    host: t.host?.id ?? null, name: t.customName ? t.name : undefined,
    pinned: !!t.pinned, tree: t.tree, focus: t.focusedPaneId,
    sizes: Object.fromEntries(t.panes.map(p => [p.id, p.zoomSize])),
  })));
}

export function rebuild(raw: string, hosts: Host[], id: () => string): WorkspaceTab[] {
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved)) throw Error("工作空间格式错误");
  return saved.flatMap(item => {
    const host = hosts.find(h => h.id === item.host);
    if (item.host !== null && !host) return [];
    const panes: Pane[] = [];
    let focus = "";
    function decode(node: Split, depth = 0): Split {
      if (depth > 64) throw Error("分屏过深");
      if (typeof node === "string") {
        const key = id();
        const size = item.sizes?.[node];
        const pane: Pane = !host ? {id:key, local:true} : panes.length
          ? {id:key, source:panes[0].id, waitingForSource:true} : {id:key, host};
        if (Number.isFinite(size) && size >= 8 && size <= 48) pane.zoomSize = size;
        panes.push(pane);
        if (item.focus === node) focus = key;
        return key;
      }
      if (!node || !["row","column"].includes(node.direction) || !Number.isFinite(node.ratio)) throw Error("分屏布局无效");
      return {id:id(), direction:node.direction, ratio:Math.max(15, Math.min(85,node.ratio)),
        first:decode(node.first, depth+1), second:decode(node.second, depth+1)};
    }
    const tree = decode(item.tree);
    const name = typeof item.name === "string" ? item.name : "";
    return [{id:panes[0].id, host, panes, tree, focusedPaneId:focus || panes[0].id,
      name:name || host?.name || "本地终端", customName:!!name, pinned:!!item.pinned}];
  });
}
