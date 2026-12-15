import type { WorkspaceTab } from "./data";

export function tabDisplayNames(tabs: WorkspaceTab[]) {
  const names = new Map<string, string>();
  const groups = new Map<string, WorkspaceTab[]>();
  for (const tab of tabs) {
    if (!tab.host || tab.container || tab.customName) continue;
    const group = groups.get(tab.host.id) ?? [];
    group.push(tab);
    groups.set(tab.host.id, group);
  }
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((tab, i) => names.set(tab.id, `${tab.name} #${i + 1}`));
  }
  return names;
}
