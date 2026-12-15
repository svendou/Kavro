export function searchTerms(query: string) {
  return query.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchRank(terms: string[], ...fields: string[]) {
  if (!terms.length) return 0;
  const values = fields.map(s => s.normalize("NFKC").toLowerCase());
  let score = 0;
  for (const term of terms) {
    if (values[0] === term) continue;
    if (values[0].startsWith(term)) score += 1;
    else if (values[0].includes(term)) score += 2;
    else if (values.some(s => s.includes(term))) score += 3;
    else return Infinity;
  }
  return score;
}

export function remember(ids: string[], id: string) {
  return [id, ...ids.filter(item => item !== id)].slice(0, 30);
}

export function readIds(key: string): string[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(items) ? [...new Set(items.filter(id => typeof id === "string"))] : [];
  } catch { return []; }
}
