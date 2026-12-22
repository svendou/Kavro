export function estimateColumnWidth(name: string, sample: (string | null)[]): number {
  const values = [name, ...sample.filter((v): v is string => typeof v === "string")];
  const longest = Math.max(...values.map((value) => value.split(/[\r\n]/)[0].length), 0);
  if (/^(id|count|enabled|active|status|flag|sort|order|priority)$/i.test(name)) return 88;
  if (/(date|time|created|updated|at)$/i.test(name)) return Math.min(160, Math.max(120, longest * 8 + 30));
  return Math.max(72, Math.min(320, longest * 8 + 32));
}

export function toHex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, 2048); i += 16) {
    const slice = bytes.slice(i, i + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47, " ")}  ${ascii}`);
  }
  return lines.join("\n");
}

export function isImagePreviewable(text: string): boolean {
  const s = text.trim();
  return (
    /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(s) ||
    /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg)(\?\S*)?$/i.test(s)
  );
}

export function parseEnumOptions(colType?: string): string[] {
  if (!colType) return [];
  const m = colType.trim().match(/^enum\s*\((.+)\)$/i);
  if (!m) return [];
  const opts: string[] = [];
  const re = /'((?:[^'\\]|''|\\.)*)'/g;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(m[1])) !== null) {
    opts.push(hit[1].replace(/''/g, "'").replace(/\\(['\\])/g, "$1"));
  }
  return opts;
}

export function isDateTimeType(colType?: string): boolean {
  return Boolean(colType && /^(date|datetime|timestamp|time)/i.test(colType.trim()));
}

export function isBoolType(colType?: string): boolean {
  return Boolean(colType && /^(tinyint\(1\)|bool|boolean|bit\(1\))(\s+unsigned)?$/i.test(colType.trim()));
}

export function isJsonLike(colType?: string, text?: string): boolean {
  if (colType && /json/i.test(colType)) return true;
  const s = (text ?? "").trim();
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function previewCellText(value: string, maxLen = 256): string {
  return value.length > maxLen ? value.slice(0, maxLen) + "…" : value;
}
