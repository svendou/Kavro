export type HostCommandEntry = {
  cmd: string;
  cwd?: string;
  count: number;
  at: number;
};

const STORAGE_PREFIX = "kavro-term-history-v1:";
const MAX_ENTRIES = 120;
const SENSITIVE_RX = /(password|passwd|secret|token|passphrase|api[_-]?key|authorization)\s*[=: ]/i;

export function isSensitiveCommand(cmd: string): boolean {
  return SENSITIVE_RX.test(cmd);
}

export function loadHostHistory(hostKey: string | undefined): HostCommandEntry[] {
  if (!hostKey) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PREFIX + hostKey) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is HostCommandEntry =>
        Boolean(item) &&
        typeof item.cmd === "string" &&
        typeof item.count === "number" &&
        typeof item.at === "number",
    );
  } catch {
    return [];
  }
}

export function saveHostHistory(hostKey: string | undefined, entries: HostCommandEntry[]): void {
  if (!hostKey) return;
  try {
    localStorage.setItem(STORAGE_PREFIX + hostKey, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // Ignore quota errors
  }
}

export function recordHostCommand(
  entries: HostCommandEntry[],
  cmd: string,
  cwd?: string,
  now = Date.now(),
): HostCommandEntry[] {
  const trimmed = cmd.trim();
  if (!trimmed || trimmed.length > 512 || isSensitiveCommand(trimmed)) return entries;
  const normCwd = cwd || undefined;
  const sameKey = (e: HostCommandEntry) => e.cmd === trimmed && (e.cwd || undefined) === normCwd;
  const existing = entries.find(sameKey);
  const nextEntry: HostCommandEntry = {
    cmd: trimmed,
    cwd: normCwd,
    count: (existing?.count ?? 0) + 1,
    at: now,
  };
  return [nextEntry, ...entries.filter((e) => !sameKey(e))].slice(0, MAX_ENTRIES);
}

export function pickTerminalSuggestion(params: {
  prefix: string;
  cwd?: string;
  sessionHistory: string[];
  hostHistory: HostCommandEntry[];
  recent?: string[];
  favorites: string[];
  common: string[];
}): string {
  const { prefix, cwd, sessionHistory, hostHistory, recent, favorites, common } = params;
  if (!prefix) return "";
  const isMatch = (candidate: string) => candidate.length > prefix.length && candidate.startsWith(prefix);

  // 1. Same-CWD persistent history (most recent + frequent)
  if (cwd) {
    const cwdMatches = hostHistory
      .filter((e) => e.cwd === cwd && isMatch(e.cmd))
      .sort((a, b) => b.at - a.at || b.count - a.count);
    if (cwdMatches.length) return cwdMatches[0].cmd.slice(prefix.length);
  }

  // 2. Current session history (most recent first)
  const sessionMatch = sessionHistory.find(isMatch);
  if (sessionMatch) return sessionMatch.slice(prefix.length);

  // 3. Persistent host history (most recent & frequent)
  const hostMatches = hostHistory
    .filter((e) => isMatch(e.cmd))
    .sort((a, b) => b.at - a.at || b.count - a.count);
  if (hostMatches.length) return hostMatches[0].cmd.slice(prefix.length);

  // 4. Cross-session recent, favorites, and common commands (require >= 2 chars for generic lists)
  const recentMatch = recent?.find(isMatch);
  if (recentMatch) return recentMatch.slice(prefix.length);
  if (prefix.length >= 2) {
    const fallback = favorites.find(isMatch) ?? common.find(isMatch);
    if (fallback) return fallback.slice(prefix.length);
  }
  return "";
}

export function nextSuggestionWord(suggestion: string): string {
  if (!suggestion) return "";
  const m = suggestion.match(/^(\s*\/?[^\s/]+\/?)/);
  return m ? m[1] : suggestion;
}
