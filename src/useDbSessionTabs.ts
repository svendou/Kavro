export type SessionTabSnapshot<K extends string = string> = {
  profileId: string;
  database: string;
  schema?: string;
  kind: K;
  name: string;
  queryId?: string;
};

export const SESSION_TABS_KEY = "kavro-db-session-tabs-v1";

export function loadSessionTabs<K extends string = string>(
  storage: Pick<Storage, "getItem">,
): SessionTabSnapshot<K>[] {
  try {
    const raw = JSON.parse(storage.getItem(SESSION_TABS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveSessionTabs<K extends string = string>(
  storage: Pick<Storage, "setItem">,
  tabs: SessionTabSnapshot<K>[],
  limit = 20,
): SessionTabSnapshot<K>[] {
  const trimmed = tabs.slice(0, limit);
  try {
    storage.setItem(SESSION_TABS_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn("保存会话标签页失败:", err);
  }
  return trimmed;
}
