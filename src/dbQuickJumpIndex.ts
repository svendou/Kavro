export type QuickJumpIndexItem<T = unknown> = {
  key: string;
  label: string;
  sub: string;
  kindLabel: string;
  labelLower: string;
  searchLower: string;
  payload: T;
};

export function formatObjectKindLabel(kind: string): string {
  switch (kind) {
    case "view":
      return "视图";
    case "key":
      return "Key";
    case "collection":
      return "集合";
    case "query":
      return "查询";
    default:
      return "表";
  }
}

export function createQuickJumpItem<T>(
  key: string,
  label: string,
  sub: string,
  kind: string,
  payload: T,
): QuickJumpIndexItem<T> {
  const labelLower = label.toLowerCase();
  return {
    key,
    label,
    sub,
    kindLabel: formatObjectKindLabel(kind),
    labelLower,
    searchLower: `${sub} / ${label}`.toLowerCase(),
    payload,
  };
}

export function filterQuickJumpIndex<T>(
  index: readonly QuickJumpIndexItem<T>[],
  rawQuery: string,
): QuickJumpIndexItem<T>[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return index.slice();

  const tokens = q.split(/[\s/]+/).filter(Boolean);
  const matches: { item: QuickJumpIndexItem<T>; score: number }[] = [];

  for (const item of index) {
    if (!tokens.every((t) => item.searchLower.includes(t))) continue;
    const focus = tokens[tokens.length - 1] ?? q;
    let score = 0;
    if (item.labelLower === focus) score = 3;
    else if (item.labelLower.startsWith(focus)) score = 2;
    else if (item.labelLower.includes(focus)) score = 1;
    matches.push({ item, score });
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.map((m) => m.item);
}
