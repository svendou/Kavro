export type QuickJumpEntry = {
  count: number;
  lastAt: number;
};

const STORAGE_KEY = "kavro.db.quickJumpHistory.v1";
const DEFAULT_MAX_ENTRIES = 100;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadQuickJumpHistory(storage: StorageLike): Record<string, QuickJumpEntry> {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, QuickJumpEntry>) : {};
  } catch {
    return {};
  }
}

export function recordQuickJumpHit(
  storage: StorageLike,
  key: string,
  now = Date.now(),
  maxEntries = DEFAULT_MAX_ENTRIES,
): Record<string, QuickJumpEntry> {
  const history = loadQuickJumpHistory(storage);
  if (!key) return history;
  const prev = history[key];
  history[key] = { count: (prev?.count ?? 0) + 1, lastAt: now };
  const keys = Object.keys(history);
  if (keys.length > maxEntries) {
    keys.sort((a, b) => (history[a]?.lastAt ?? 0) - (history[b]?.lastAt ?? 0));
    for (let i = 0; i < keys.length - maxEntries; i++) {
      delete history[keys[i]];
    }
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(history));
  } catch {
    // ignore quota errors
  }
  return history;
}

export function clearQuickJumpHistory(storage: StorageLike): void {
  try {
    storage.setItem(STORAGE_KEY, "{}");
  } catch {
    // ignore quota errors
  }
}

export function sortQuickJumpItems<T extends { key: string }>(
  items: T[],
  history: Record<string, QuickJumpEntry>,
): T[] {
  return items
    .map((item, idx) => ({ item, idx, hit: history[item.key] }))
    .sort((a, b) => {
      const aPinned = a.hit ? 1 : 0;
      const bPinned = b.hit ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      if (a.hit && b.hit) {
        if (b.hit.lastAt !== a.hit.lastAt) return b.hit.lastAt - a.hit.lastAt;
        if (b.hit.count !== a.hit.count) return b.hit.count - a.hit.count;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}
