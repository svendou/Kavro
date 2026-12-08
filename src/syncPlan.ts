export type Snapshot = Record<string, unknown>;
export type Fingerprints = Record<string, string>;

function record(value: unknown): value is Snapshot {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function normalizeSnapshot(snapshot: Snapshot): Snapshot {
  const { "kavro-hosts": legacy, ...current } = snapshot;
  const result: Snapshot = {};
  if (Array.isArray(legacy)) {
    for (const host of legacy) {
      if (record(host) && typeof host.id === "string" && host.id) result["kavro-host:" + host.id] = host;
    }
  }
  for (const [key, value] of Object.entries(current)) {
    if (key.startsWith("kavro-host:") && value === null) delete result[key];
    else result[key] = value;
  }
  return result;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (record(value)) {
    return "{" + Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

export async function fingerprintSnapshot(snapshot: Snapshot): Promise<Fingerprints> {
  const encoder = new TextEncoder();
  const entries = await Promise.all(Object.entries(snapshot).map(async ([key, value]) => {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(canonical(value))));
    return [key, Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")] as const;
  }));
  return Object.fromEntries(entries);
}

export function planSync(local: Fingerprints, remote: Fingerprints, base: Fingerprints, pull: boolean, push: boolean) {
  const nextBase: Fingerprints = {};
  const pullKeys: string[] = [];
  const pushKeys: string[] = [];
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base)])) {
    const here = local[key];
    const there = remote[key];
    const known = base[key];
    const localChanged = here !== known;
    const remoteChanged = there !== known;
    if (here === there) {
      if (here !== undefined) nextBase[key] = here;
    } else if (!localChanged && pull) {
      pullKeys.push(key);
      if (there !== undefined) nextBase[key] = there;
    } else if (!remoteChanged && push) {
      pushKeys.push(key);
      if (here !== undefined) nextBase[key] = here;
    } else {
      if (known !== undefined) nextBase[key] = known;
      if (localChanged && remoteChanged) conflicts.push(key);
    }
  }
  return { pullKeys, pushKeys, conflicts, nextBase };
}

export function applySyncKeys(target: Snapshot, source: Snapshot, keys: string[]): Snapshot {
  const next = { ...target };
  for (const key of keys) {
    if (Object.hasOwn(source, key)) next[key] = source[key];
    else delete next[key];
  }
  return next;
}
