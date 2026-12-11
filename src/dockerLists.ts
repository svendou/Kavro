import { message, request } from "./data";
import type { Host } from "./data";

export type DockerItem = {
  ID: string; Names?: string; Image?: string; Ports?: string; State?: string;
  Status?: string; Repository?: string; Tag?: string; Size?: string; CreatedAt?: string; Used?: boolean;
};
type ListKind = "containers" | "images";
type DockerList = {
  items?: DockerItem[]; checkedAt?: number; error?: string; missing?: boolean; invalidated?: boolean;
  session?: string; pending?: boolean; manual?: boolean;
};
type DockerLists = Partial<Record<ListKind, DockerList>>;

const maxAge = 30_000;
const empty: DockerLists = {};
const entries = new Map<string, DockerLists>();
const listeners = new Set<() => void>();

export function dockerListKey(host: Host | undefined, session: string | null) {
  if (!session) return null;
  return host?.fingerprint
    ? JSON.stringify([host.id, host.hostname, host.port, host.username, host.fingerprint, host.keyFile, host.agent])
    : session;
}

export function readDockerLists(key: string | null): DockerLists {
  return key ? entries.get(key) ?? empty : empty;
}

export function subscribeDockerLists(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(key: string, value: DockerLists) {
  entries.set(key, value);
  for (const listener of listeners) listener();
}

export function refreshDockerList(key: string, session: string, kind: ListKind, force = false) {
  const lists = readDockerLists(key);
  const previous = lists[kind];
  const sameSession = previous?.session === session;
  if (previous?.pending && sameSession && (!force || previous.manual)) return;
  if (!force && previous?.checkedAt !== undefined && Date.now() - previous.checkedAt < maxAge
      && ((!previous.error && !previous.missing) || sameSession)) return;
  const pending = { items: previous?.items, missing: previous?.missing, pending: true, session, manual: force };
  publish(key, { ...lists, [kind]: pending });

  function finish(result: DockerList) {
    const current = readDockerLists(key);
    if (current[kind] === pending) publish(key, { ...current, [kind]: { ...result, session, checkedAt: Date.now() } });
  }

  void request<DockerItem[] | null>("docker_list", { id: session, images: kind === "images" }).then(
    (items) => finish(items === null ? { missing: true } : { items }),
    (error) => finish({ items: previous?.items, error: message(error) }),
  );
}

export function invalidateDockerLists(key: string) {
  const lists = readDockerLists(key);
  publish(key, {
    containers: { items: lists.containers?.items, invalidated: true },
    images: { items: lists.images?.items, invalidated: true },
  });
}
