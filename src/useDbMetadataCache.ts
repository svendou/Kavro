export type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

type PrefixInvalidatable = {
  invalidatePrefix(prefix: string): number;
  clear(): void;
};

const cacheRegistry = new Set<PrefixInvalidatable>();

export function clearProfileCaches(profileId: string): number {
  if (!profileId) return 0;
  const prefix = JSON.stringify([profileId]).slice(0, -1) + ",";
  let removed = 0;
  for (const cache of cacheRegistry) {
    removed += cache.invalidatePrefix(prefix);
  }
  return removed;
}

export function clearAllMetadataCaches(): void {
  for (const cache of cacheRegistry) {
    cache.clear();
  }
}

export function createMetadataCache<T>(
  ttlMs = 60_000,
  now: () => number = () => Date.now(),
  register = true,
) {
  const entries = new Map<string, CacheEntry<T>>();
  const cache = {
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
    invalidatePrefix(prefix: string): number {
      let removed = 0;
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    clear(): void {
      entries.clear();
    },
    size(): number {
      return entries.size;
    },
  };
  if (register) cacheRegistry.add(cache);
  return cache;
}

export function buildMetaCacheKey(
  profileId: string,
  database?: string,
  schema?: string,
  extra?: string,
): string {
  return JSON.stringify([profileId, database ?? "", schema ?? "", extra ?? ""]);
}
