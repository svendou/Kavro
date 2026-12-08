export type FolderPlacement = "before" | "inside" | "after";
export type MoveFolder = (source: string, target: string | undefined, placement: FolderPlacement) => void;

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
  function destinationFor(source: string, target: string | undefined, placement: FolderPlacement) {
    const folder = byId.get(source);
    if (!folder || source === target || (target && !byId.has(target))) return;
    if (!target && placement !== "inside") return;
    const parent = placement === "inside" ? target : target && parents.get(target);
    if (parent && lineage(parent).some((ancestor) => ancestor.id === source)) return;
    if (placement === "inside" && parents.get(source) === parent) return;
    const siblings = children(parent).filter((item) => item.id !== source);
    if (siblings.some((item) => item.name === folder.name)) return;
    const insertion = placement === "inside" ? siblings.length
      : siblings.findIndex((item) => item.id === target) + Number(placement === "after");
    return { folder, parent, siblings, insertion };
  }
  function moveFolder(source: string, target: string | undefined, placement: FolderPlacement) {
    const destination = destinationFor(source, target, placement);
    if (!destination) return;
    const { folder, parent, siblings, insertion } = destination;
    siblings.splice(insertion, 0, { ...folder, parent });
    return siblings.flatMap((item, order) => item.id === source || item.order !== order
      ? [{ ...item, order }] : []);
  }
  return { byId, parents, children, lineage, descendants, label, destinationFor, moveFolder };
}
