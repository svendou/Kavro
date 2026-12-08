import { moveItem } from "./data";

export type Folder = { id: string; name: string; parent?: string; order?: number };

export function folderTree(folders: Folder[]) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const childrenByParent = new Map<string | undefined, Folder[]>();
  function validParent(folder: Folder) {
    const seen = new Set([folder.id]);
    let cursor = folder.parent;
    while (cursor) {
      if (seen.has(cursor)) return;
      seen.add(cursor);
      cursor = byId.get(cursor)?.parent;
    }
    return folder.parent && byId.has(folder.parent) ? folder.parent : undefined;
  }
  const parents = new Map(folders.map((folder) => [folder.id, validParent(folder)]));
  for (const folder of [...folders].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
    const parent = parents.get(folder.id);
    const siblings = childrenByParent.get(parent) ?? [];
    siblings.push(folder);
    childrenByParent.set(parent, siblings);
  }
  const children = (parent?: string) => childrenByParent.get(parent) ?? [];
  function lineage(id: string) {
    const path: Folder[] = [];
    for (let cursor: string | undefined = id; cursor; cursor = parents.get(cursor)) {
      const folder = byId.get(cursor);
      if (folder) path.unshift(folder);
    }
    return path;
  }
  function descendants(parent?: string): Folder[] {
    return children(parent).flatMap((folder) => [folder, ...descendants(folder.id)]);
  }
  const label = (id: string) => lineage(id).map((folder) => folder.name).join(" / ") || id;
  function reorderSiblings(moved: string, target: string) {
    const parent = parents.get(target);
    if (parents.get(moved) !== parent) return;
    return moveItem(children(parent), moved, target)?.map((folder, order) => ({ ...folder, order }));
  }
  return { byId, parents, children, lineage, descendants, label, reorderSiblings };
}
