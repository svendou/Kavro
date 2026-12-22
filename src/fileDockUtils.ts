export function childPath(base: string, entry: string, remote: boolean): string {
  const separator = !remote && base.includes("\\") ? "\\" : "/";
  return base.endsWith(separator) ? base + entry : base + separator + entry;
}

export function filePathParts(path: string, windows: boolean): { name: string; path: string }[] {
  if (!path) return [];
  if (path === "此电脑") return [{ name: path, path }];
  const separator = windows ? "\\" : "/";
  const normalized = windows ? path.replaceAll("/", separator) : path;
  const root = windows
    ? normalized.match(/^(?:\\\\\?\\UNC\\[^\\]+\\[^\\]+|\\\\(?:\?\\)?[^\\]+\\[^\\]+|(?:\\\\\?\\)?[A-Za-z]:)\\?/i)?.[0] ?? ""
    : normalized.startsWith("/") ? "/" : "";
  let parent = root;
  const parts = root ? [{ name: root.length === 3 && root[1] === ":" ? root.slice(0, 2) : root, path: root }] : [];
  for (const name of normalized.slice(root.length).split(separator).filter(Boolean)) {
    parent += (parent && !parent.endsWith(separator) ? separator : "") + name;
    parts.push({ name, path: parent });
  }
  return parts;
}

export const fileDateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export const fileNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function fileEntryType(entry: { dir: boolean; name: string }): string {
  return entry.dir ? "文件夹" : entry.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? "文件";
}
