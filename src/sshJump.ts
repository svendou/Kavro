export const MAX_JUMP_DEPTH = 5;

export type JumpHostLike = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  jumpHost?: string;
  [k: string]: unknown;
};

export type JumpConnectionNode<H extends JumpHostLike> = H & {
  settings?: unknown;
  jump?: JumpConnectionNode<H>;
};

function createsCycleOrTooDeep<H extends JumpHostLike>(
  currentId: string,
  candidateId: string,
  byId: ReadonlyMap<string, H>,
): boolean {
  if (candidateId === currentId) return true;
  const seen = new Set<string>([currentId]);
  let cursor: string | undefined = candidateId;
  let depth = 0;
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    depth += 1;
    if (depth > MAX_JUMP_DEPTH) return true;
    cursor = byId.get(cursor)?.jumpHost;
  }
  return false;
}

export function jumpHostCandidates<H extends JumpHostLike>(
  currentId: string,
  hosts: readonly H[],
): H[] {
  const byId = new Map(hosts.map((h) => [h.id, h]));
  return hosts.filter((h) => !createsCycleOrTooDeep(currentId, h.id, byId));
}

export function buildJumpConnection<H extends JumpHostLike>(
  jumpHostId: string | undefined,
  hosts: readonly H[],
  settings?: unknown,
  visited = new Set<string>(),
  depth = 0,
): JumpConnectionNode<H> | undefined {
  if (!jumpHostId || depth >= MAX_JUMP_DEPTH || visited.has(jumpHostId)) return undefined;
  const target = hosts.find((h) => h.id === jumpHostId);
  if (!target) return undefined;
  const nextVisited = new Set(visited);
  nextVisited.add(jumpHostId);
  const nested = buildJumpConnection(target.jumpHost, hosts, settings, nextVisited, depth + 1);
  return {
    ...target,
    ...(settings !== undefined ? { settings } : {}),
    ...(nested ? { jump: nested } : {}),
  };
}

export function attachJumpConnection<H extends JumpHostLike>(
  host: H,
  hosts: readonly H[],
  settings?: unknown,
): JumpConnectionNode<H> {
  const visited = new Set<string>([host.id]);
  const jump = buildJumpConnection(host.jumpHost, hosts, settings, visited, 0);
  return {
    ...host,
    ...(jump ? { jump } : {}),
  };
}

export function dependentJumpHosts<H extends JumpHostLike>(
  targetId: string,
  hosts: readonly H[],
): H[] {
  return hosts.filter((h) => h.jumpHost === targetId);
}

export function clearDeletedJumpHost<H extends JumpHostLike>(
  deletedId: string,
  hosts: readonly H[],
): H[] {
  return hosts
    .filter((h) => h.jumpHost === deletedId)
    .map((h) => {
      const next = { ...h };
      delete next.jumpHost;
      return next;
    });
}

export function jumpHostLabel<H extends JumpHostLike>(
  host: H,
  hosts: readonly H[],
): string {
  if (!host.jumpHost) return "";
  const jump = hosts.find((h) => h.id === host.jumpHost);
  return jump ? `经由 ${jump.name}` : "";
}

export function resolveImportedJumpHosts<H extends JumpHostLike>(
  imported: readonly (H & { proxyJump?: string })[],
  existing: readonly H[],
): H[] {
  const byName = new Map<string, string>();
  for (const h of existing) {
    byName.set(h.name.toLowerCase(), h.id);
  }
  for (const h of imported) {
    byName.set(h.name.toLowerCase(), h.id);
  }
  return imported.map((item) => {
    const { proxyJump, ...rest } = item;
    const rawAlias = proxyJump?.split(",")[0]?.trim();
    const aliasName = rawAlias?.includes("@") ? rawAlias.split("@").pop()?.split(":")[0] : rawAlias?.split(":")[0];
    const matchedId = aliasName ? byName.get(aliasName.toLowerCase()) : undefined;
    const base = rest as unknown as H;
    if (matchedId && matchedId !== base.id) {
      return { ...base, jumpHost: matchedId };
    }
    return base;
  });
}

function formatEndpoint(host: JumpHostLike, includePort = true): string {
  const h = host.hostname.includes(":") && !host.hostname.startsWith("[") ? `[${host.hostname}]` : host.hostname;
  const portPart = includePort && host.port !== 22 ? `:${host.port}` : "";
  return `${host.username}@${h}${portPart}`;
}

export function buildSshCommand<H extends JumpHostLike>(
  host: H,
  hosts: readonly H[],
): string {
  const jumps: string[] = [];
  const visited = new Set<string>([host.id]);
  let cursor = host.jumpHost;
  while (cursor && jumps.length < MAX_JUMP_DEPTH && !visited.has(cursor)) {
    visited.add(cursor);
    const hop = hosts.find((h) => h.id === cursor);
    if (!hop) break;
    jumps.push(formatEndpoint(hop, true));
    cursor = hop.jumpHost;
  }
  const parts = ["ssh"];
  if (jumps.length) {
    parts.push("-J", jumps.reverse().join(","));
  }
  if (host.port !== 22) {
    parts.push("-p", String(host.port));
  }
  parts.push(formatEndpoint(host, false));
  return parts.join(" ");
}

export type GroupedJumpOption = {
  value: string;
  label: string;
  group: string;
};

export function buildGroupedJumpOptions<T extends { id: string; group: string }>({
  candidates,
  folderOrderIds,
  folderLabel,
  formatLabel,
}: {
  candidates: T[];
  folderOrderIds: string[];
  folderLabel: (groupId: string) => string | undefined;
  formatLabel: (host: T) => string;
}): GroupedJumpOption[] {
  const order = new Map<string, number>();
  folderOrderIds.forEach((gid, idx) => order.set(gid, idx));
  return candidates
    .slice()
    .sort((a, b) => (order.get(a.group) ?? 9999) - (order.get(b.group) ?? 9999))
    .map((h) => ({
      value: h.id,
      label: formatLabel(h),
      group: (h.group && folderLabel(h.group)) || "未分组",
    }));
}
