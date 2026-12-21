export type SavedQuery = {
  id: string;
  name: string;
  sql: string;
  updatedAt: number;
};

const STORE_PREFIX = "kavro-db-queries-v1:";
const LEGACY_PREFIX = "kavro-local-sql-";
export const QUERIES_CHANGED_EVENT = "kavro-db-queries-changed";

function notify(scopeKey: string) {
  window.dispatchEvent(new CustomEvent(QUERIES_CHANGED_EVENT, { detail: scopeKey }));
}

function migrateLegacy(scopeKey: string): SavedQuery[] {
  try {
    const raw = localStorage.getItem(LEGACY_PREFIX + scopeKey);
    if (!raw) return [];
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    let titles: Record<string, string> = {};
    try {
      titles = JSON.parse(localStorage.getItem(LEGACY_PREFIX + scopeKey + ":titles") ?? "{}") ?? {};
    } catch {
      titles = {};
    }
    const migrated: SavedQuery[] = items
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      .map((sql, idx) => ({
        id: crypto.randomUUID(),
        name: titles[sql]?.trim() || `查询 ${idx + 1}`,
        sql,
        updatedAt: Date.now() - idx,
      }));
    localStorage.setItem(STORE_PREFIX + scopeKey, JSON.stringify(migrated));
    return migrated;
  } catch {
    return [];
  }
}

export function listSavedQueries(scopeKey: string): SavedQuery[] {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + scopeKey);
    if (raw === null) return migrateLegacy(scopeKey);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedQuery =>
        item &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.sql === "string",
    );
  } catch {
    return [];
  }
}

function writeQueries(scopeKey: string, list: SavedQuery[]) {
  localStorage.setItem(STORE_PREFIX + scopeKey, JSON.stringify(list.slice(0, 100)));
  notify(scopeKey);
}

export function saveQuery(
  scopeKey: string,
  entry: { id?: string; name?: string; sql: string },
): SavedQuery {
  const list = listSavedQueries(scopeKey);
  const now = Date.now();
  const existingIndex = entry.id ? list.findIndex((q) => q.id === entry.id) : -1;
  if (existingIndex >= 0) {
    const current = list[existingIndex];
    const updated: SavedQuery = {
      ...current,
      name: entry.name?.trim() || current.name,
      sql: entry.sql,
      updatedAt: now,
    };
    const next = [...list];
    next[existingIndex] = updated;
    writeQueries(scopeKey, next);
    return updated;
  }
  const defaultName = `查询 ${list.length + 1}`;
  const created: SavedQuery = {
    id: entry.id || crypto.randomUUID(),
    name: entry.name?.trim() || defaultName,
    sql: entry.sql,
    updatedAt: now,
  };
  writeQueries(scopeKey, [created, ...list]);
  return created;
}

export function renameSavedQuery(scopeKey: string, id: string, name: string): SavedQuery | undefined {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  const list = listSavedQueries(scopeKey);
  const idx = list.findIndex((q) => q.id === id);
  if (idx < 0) return undefined;
  const updated: SavedQuery = { ...list[idx], name: trimmed, updatedAt: Date.now() };
  const next = [...list];
  next[idx] = updated;
  writeQueries(scopeKey, next);
  return updated;
}

export function deleteSavedQuery(scopeKey: string, id: string) {
  const list = listSavedQueries(scopeKey);
  const next = list.filter((q) => q.id !== id);
  writeQueries(scopeKey, next);
}
