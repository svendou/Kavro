export type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export function createMetadataCache<T>(ttlMs = 60_000, now: () => number = () => Date.now()) {
  const entries = new Map<string, CacheEntry<T>>();
  return {
    get(key: string): T | undefined {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (now() >= hit.expiresAt) {
        entries.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T, customTtlMs = ttlMs): void {
      entries.set(key, { value, expiresAt: now() + customTtlMs });
    },
    invalidate(key: string): void {
      entries.delete(key);
    },
    clear(): void {
      entries.clear();
    },
    size(): number {
      return entries.size;
    },
  };
}

export function buildMetaCacheKey(
  profileId: string,
  database?: string,
  schema?: string,
  extra?: string,
): string {
  return [profileId, database ?? "", schema ?? "", extra ?? ""].join("|");
}
