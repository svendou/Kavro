export type DbGridViewPref = {
  frozenCount?: number;
  hiddenColNames?: string[];
  colWidths?: Record<string, number>;
  /** @deprecated legacy index-based fields kept for backward migration */
  hiddenCols?: number[];
  /** @deprecated legacy index-based fields kept for backward migration */
  widths?: number[];
  updatedAt: number;
};

const STORAGE_KEY = "kavro.db.gridPrefs.v1";
const DEFAULT_MAX_ENTRIES = 80;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function readStore(storage: StorageLike): Record<string, DbGridViewPref> {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, DbGridViewPref>) : {};
  } catch {
    return {};
  }
}

export function buildGridPrefKey(
  profileId: string,
  database?: string,
  schema?: string,
  table?: string,
): string {
  return JSON.stringify([profileId, database ?? "", schema ?? "", table ?? ""]);
}

function legacyKeyFromJsonKey(key: string): string | undefined {
  if (!key.startsWith("[")) return undefined;
  try {
    const parts = JSON.parse(key);
    if (Array.isArray(parts) && parts.length === 4 && parts.every((x) => typeof x === "string")) {
      return parts.join("|");
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function loadGridViewPref(storage: StorageLike, key: string): DbGridViewPref | undefined {
  if (!key) return undefined;
  const store = readStore(storage);
  if (store[key]) return store[key];
  const legacyKey = legacyKeyFromJsonKey(key);
  if (legacyKey && store[legacyKey]) {
    const migrated = store[legacyKey];
    store[key] = migrated;
    delete store[legacyKey];
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore quota errors
    }
    return migrated;
  }
  return undefined;
}

export function saveGridViewPref(
  storage: StorageLike,
  key: string,
  pref: Omit<DbGridViewPref, "updatedAt">,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now(),
): void {
  if (!key) return;
  const store = readStore(storage);
  store[key] = { ...pref, updatedAt: now };
  const keys = Object.keys(store);
  if (keys.length > maxEntries) {
    keys.sort((a, b) => (store[a]?.updatedAt ?? 0) - (store[b]?.updatedAt ?? 0));
    const removeCount = keys.length - maxEntries;
    for (let i = 0; i < removeCount; i++) {
      delete store[keys[i]];
    }
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

export function removeGridViewPref(storage: StorageLike, key: string): void {
  if (!key) return;
  const store = readStore(storage);
  if (!(key in store)) return;
  delete store[key];
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}
