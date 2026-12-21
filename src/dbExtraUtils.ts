export type NumericStats = {
  count: number;
  nonEmpty: number;
  numCount: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
};

export function computeNumericStats(values: (string | null | undefined)[]): NumericStats {
  let nonEmpty = 0;
  let numCount = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v != null && v !== "") {
      nonEmpty++;
      const n = Number(v);
      if (Number.isFinite(n)) {
        numCount++;
        sum += n;
        if (n < min) min = n;
        if (n > max) max = n;
      }
    }
  }
  return {
    count: values.length,
    nonEmpty,
    numCount,
    sum,
    avg: numCount ? sum / numCount : 0,
    min: numCount ? min : 0,
    max: numCount ? max : 0,
  };
}

export function extractSqlParams(sql: string): string[] {
  const cleaned = sql
    .replace(/'(?:''|\\'|[^'])*'/g, "''")
    .replace(/"(?:""|\\"|[^"])*"/g, '""')
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const names = new Set<string>();
  const rx = /(?:\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}|(?<!:):([a-zA-Z_][a-zA-Z0-9_]*))/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(cleaned))) {
    const name = m[1] || m[2];
    if (name) names.add(name);
  }
  return Array.from(names);
}

export function substituteSqlParams(sql: string, values: Record<string, string>): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "\\" && i + 1 < sql.length) {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    const rest = sql.slice(i);
    const mDollar = rest.match(/^\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}/);
    if (mDollar) {
      const raw = values[mDollar[1]] ?? "";
      out += /^-?\d+(?:\.\d+)?$/.test(raw.trim()) ? raw.trim() : "'" + raw.replaceAll("'", "''") + "'";
      i += mDollar[0].length;
      continue;
    }
    if (ch === ":" && sql[i - 1] !== ":") {
      const mColon = rest.match(/^:([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (mColon) {
        const raw = values[mColon[1]] ?? "";
        out += /^-?\d+(?:\.\d+)?$/.test(raw.trim()) ? raw.trim() : "'" + raw.replaceAll("'", "''") + "'";
        i += mColon[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

const SQL_KEYWORDS = new Set([
  "select", "from", "where", "and", "or", "not", "in", "is", "null", "like", "ilike",
  "order", "by", "group", "having", "limit", "offset", "as", "on", "join", "left",
  "right", "inner", "outer", "cross", "union", "all", "distinct", "insert", "into",
  "values", "update", "set", "delete", "create", "alter", "drop", "table", "index",
  "view", "database", "primary", "key", "foreign", "references", "default", "begin",
  "commit", "rollback", "explain", "case", "when", "then", "else", "end", "count",
  "sum", "avg", "min", "max", "desc", "asc", "between", "exists", "truncate",
]);

export function transformSqlCase(sql: string, mode: "upper" | "lower"): string {
  return sql.replace(/'(?:''|\\'|[^'])*'|"[^"]*"|\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (match, word) => {
    if (!word) return match;
    if (!SQL_KEYWORDS.has(word.toLowerCase())) return match;
    return mode === "upper" ? word.toUpperCase() : word.toLowerCase();
  });
}

export type DictColumn = {
  name: string;
  type: string;
  nullable: boolean;
  pk: boolean;
  def: string;
  comment: string;
};

export type DictTable = {
  name: string;
  comment?: string;
  columns: DictColumn[];
};

export function generateDataDictionary(dbName: string, tables: DictTable[], format: "md" | "html"): string {
  if (format === "md") {
    const lines: string[] = [`# ${dbName} 数据字典`, "", `共 ${tables.length} 张表`, ""];
    for (const t of tables) {
      lines.push(`## ${t.name}${t.comment ? ` — ${t.comment}` : ""}`, "");
      lines.push("| 字段名 | 类型 | 主键 | 允许空 | 默认值 | 注释 |");
      lines.push("| --- | --- | :---: | :---: | --- | --- |");
      for (const c of t.columns) {
        const esc = (s: string) => s.replaceAll("|", "\\|").replace(/\r?\n/g, " ");
        lines.push(
          `| ${esc(c.name)} | \`${esc(c.type)}\` | ${c.pk ? "PRI" : ""} | ${c.nullable ? "YES" : "NO"} | ${esc(c.def)} | ${esc(c.comment)} |`,
        );
      }
      lines.push("");
    }
    return lines.join("\n");
  }
  const escHtml = (s: string) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const sections = tables
    .map(
      (t) =>
        `<section><h2>${escHtml(t.name)}${t.comment ? ` <small>${escHtml(t.comment)}</small>` : ""}</h2><table><thead><tr><th>字段名</th><th>类型</th><th>主键</th><th>允许空</th><th>默认值</th><th>注释</th></tr></thead><tbody>${t.columns
          .map(
            (c) =>
              `<tr><td>${escHtml(c.name)}</td><td><code>${escHtml(c.type)}</code></td><td>${c.pk ? "PRI" : ""}</td><td>${c.nullable ? "YES" : "NO"}</td><td>${escHtml(c.def)}</td><td>${escHtml(c.comment)}</td></tr>`,
          )
          .join("")}</tbody></table></section>`,
    )
    .join("\n");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escHtml(dbName)} 数据字典</title><style>body{font-family:system-ui,sans-serif;max-width:1080px;margin:24px auto;padding:0 16px;color:#111}table{width:100%;border-collapse:collapse;margin:12px 0 28px}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;font-size:13px}th{background:#f5f5f5}code{background:#f0f0f0;padding:1px 4px;border-radius:3px}</style></head><body><h1>${escHtml(dbName)} 数据字典</h1><p>共 ${tables.length} 张表</p>${sections}</body></html>`;
}

export type ImportedProfile = {
  engine: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  path: string;
  group?: string;
};

export function parseNavicatNcx(xml: string): ImportedProfile[] {
  const results: ImportedProfile[] = [];
  const tagRx = /<Connection\b([^>]+?)\/?>(?:<\/Connection>)?/gi;
  const attrRx = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
  const typeMap: Record<string, string> = {
    MYSQL: "MySQL",
    MARIADB: "MariaDB",
    PGSQL: "PostgreSQL",
    POSTGRESQL: "PostgreSQL",
    SQLITE: "SQLite",
    MSSQL: "SQL Server",
    ORACLE: "Oracle",
    MONGODB: "MongoDB",
    REDIS: "Redis",
  };
  const defaultPort: Record<string, number> = {
    MySQL: 3306,
    MariaDB: 3306,
    PostgreSQL: 5432,
    SQLite: 0,
    "SQL Server": 1433,
    Oracle: 1521,
    MongoDB: 27017,
    Redis: 6379,
  };
  let m: RegExpExecArray | null;
  while ((m = tagRx.exec(xml))) {
    const attrs: Record<string, string> = {};
    let am: RegExpExecArray | null;
    while ((am = attrRx.exec(m[1]))) {
      attrs[am[1]] = am[2];
    }
    const rawType = (attrs.ConnType || attrs.Type || "MYSQL").toUpperCase();
    const engine = typeMap[rawType] ?? "MySQL";
    const port = Number(attrs.Port) || defaultPort[engine] || 3306;
    results.push({
      engine,
      name: attrs.ConnectionName || attrs.Name || attrs.Host || "导入连接",
      host: attrs.Host || "localhost",
      port,
      database: attrs.Database || attrs.InitialDatabase || "",
      user: attrs.UserName || attrs.User || "",
      path: engine === "SQLite" ? attrs.DatabaseFileName || "" : "",
      group: attrs.GroupName || undefined,
    });
  }
  return results;
}

export type RedisTreeNode = {
  segment: string;
  fullPrefix: string;
  folders: RedisTreeNode[];
  keys: { name: string; label: string }[];
  totalCount: number;
};

export function buildRedisKeyTree(keys: string[], separator = ":"): RedisTreeNode {
  type Internal = {
    segment: string;
    fullPrefix: string;
    folderMap: Map<string, Internal>;
    keys: { name: string; label: string }[];
  };
  const root: Internal = { segment: "", fullPrefix: "", folderMap: new Map(), keys: [] };

  for (const full of keys) {
    const parts = full.split(separator);
    if (parts.length <= 1) {
      root.keys.push({ name: full, label: full });
      continue;
    }
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i] || "(empty)";
      let next = cur.folderMap.get(seg);
      if (!next) {
        next = {
          segment: seg,
          fullPrefix: cur.fullPrefix ? cur.fullPrefix + separator + seg : seg,
          folderMap: new Map(),
          keys: [],
        };
        cur.folderMap.set(seg, next);
      }
      cur = next;
    }
    cur.keys.push({ name: full, label: parts[parts.length - 1] || full });
  }

  function finalize(node: Internal): RedisTreeNode {
    const folders = Array.from(node.folderMap.values())
      .map(finalize)
      .sort((a, b) => a.segment.localeCompare(b.segment));
    const sortedKeys = node.keys.slice().sort((a, b) => a.label.localeCompare(b.label));
    const totalCount =
      sortedKeys.length + folders.reduce((sum, f) => sum + f.totalCount, 0);
    return {
      segment: node.segment,
      fullPrefix: node.fullPrefix,
      folders,
      keys: sortedKeys,
      totalCount,
    };
  }

  return finalize(root);
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function formatHexBytes(bytes: Uint8Array, limit = 4096): string {
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, limit); i += 16) {
    const slice = bytes.slice(i, i + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47, " ")}  ${ascii}`);
  }
  if (bytes.length > limit) lines.push(`... 共 ${bytes.length} 字节（仅预览前 ${limit} 字节）`);
  return lines.join("\n");
}

export function magicHeaderHex(bytes: Uint8Array): string {
  return Array.from(bytes.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join(" ");
}

export function extractReadableStrings(bytes: Uint8Array, minLen = 4): string {
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const chunks = decoded.match(/[\u4e00-\u9fff\x20-\x7e]{4,}/g) ?? [];
  const filtered = chunks.filter((c) => c.trim().length >= minLen);
  if (!filtered.length) return "未检测到可打印文本片段，请切换 Hex 视图查看原始字节。";
  return filtered.slice(0, 600).join("\n");
}

export function isPythonPickle(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x80 && bytes[1] >= 2 && bytes[1] <= 5;
}

export function tryDecodeMsgPack(bytes: Uint8Array): unknown | undefined {
  if (!bytes.length) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pos = 0;

  function readStr(len: number): string {
    if (pos + len > bytes.length) throw Error("eof");
    const s = decoder.decode(bytes.subarray(pos, pos + len));
    pos += len;
    return s;
  }

  function read(depth: number): unknown {
    if (depth > 24 || pos >= bytes.length) throw Error("eof");
    const b = bytes[pos++];
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 256;
    if ((b & 0xe0) === 0xa0) return readStr(b & 0x1f);
    if ((b & 0xf0) === 0x90) {
      const n = b & 0x0f;
      return Array.from({ length: n }, () => read(depth + 1));
    }
    if ((b & 0xf0) === 0x80) {
      const n = b & 0x0f;
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < n; i++) obj[String(read(depth + 1))] = read(depth + 1);
      return obj;
    }
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xca: { const v = view.getFloat32(pos); pos += 4; return v; }
      case 0xcb: { const v = view.getFloat64(pos); pos += 8; return v; }
      case 0xcc: return bytes[pos++];
      case 0xcd: { const v = view.getUint16(pos); pos += 2; return v; }
      case 0xce: { const v = view.getUint32(pos); pos += 4; return v; }
      case 0xd0: { const v = view.getInt8(pos); pos += 1; return v; }
      case 0xd1: { const v = view.getInt16(pos); pos += 2; return v; }
      case 0xd2: { const v = view.getInt32(pos); pos += 4; return v; }
      case 0xd9: return readStr(bytes[pos++]);
      case 0xda: { const n = view.getUint16(pos); pos += 2; return readStr(n); }
      case 0xdb: { const n = view.getUint32(pos); pos += 4; return readStr(n); }
      case 0xdc: { const n = view.getUint16(pos); pos += 2; return Array.from({ length: n }, () => read(depth + 1)); }
      case 0xdd: { const n = view.getUint32(pos); pos += 4; return Array.from({ length: n }, () => read(depth + 1)); }
      case 0xde: {
        const n = view.getUint16(pos); pos += 2;
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) obj[String(read(depth + 1))] = read(depth + 1);
        return obj;
      }
      case 0xdf: {
        const n = view.getUint32(pos); pos += 4;
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) obj[String(read(depth + 1))] = read(depth + 1);
        return obj;
      }
      default:
        throw Error("unsupported");
    }
  }

  try {
    const val = read(0);
    if (pos !== bytes.length) return undefined;
    if (typeof val !== "object" || val === null) return undefined;
    return val;
  } catch {
    return undefined;
  }
}

export async function tryDecompressBytes(
  bytes: Uint8Array,
): Promise<{ codec: "gzip" | "deflate"; text: string } | null> {
  if (bytes.length < 2 || typeof DecompressionStream === "undefined") return null;
  const attempts: { codec: "gzip" | "deflate" | "deflate-raw"; offset: number }[] = [];
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) attempts.push({ codec: "gzip", offset: 0 });
  if (bytes[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(bytes[1])) {
    attempts.push({ codec: "deflate", offset: 0 }, { codec: "deflate-raw", offset: 2 });
  }
  const scanLimit = Math.min(64, bytes.length - 2);
  for (let i = 1; i < scanLimit; i++) {
    if (bytes[i] === 0x1f && bytes[i + 1] === 0x8b && bytes[i + 2] === 0x08) {
      attempts.push({ codec: "gzip", offset: i });
      break;
    }
    if (bytes[i] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(bytes[i + 1])) {
      attempts.push({ codec: "deflate", offset: i }, { codec: "deflate-raw", offset: i + 2 });
      break;
    }
  }
  attempts.push({ codec: "deflate-raw", offset: 0 });
  for (const { codec, offset } of attempts) {
    try {
      const ds = new DecompressionStream(codec);
      const writer = ds.writable.getWriter();
      await writer.write((offset ? bytes.subarray(offset) : bytes) as unknown as BufferSource);
      await writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: false }).decode(out);
      if (text.length) return { codec: codec === "gzip" ? "gzip" : "deflate", text };
    } catch {
      // try next codec
    }
  }
  return null;
}

export function resultMarkdown(page: { columns: string[]; rows: (string | null)[][] }): string {
  const esc = (v: string | null) =>
    (v ?? "NULL").replaceAll("|", "\\|").replace(/\r?\n/g, " ");
  const header = "| " + page.columns.map(esc).join(" | ") + " |";
  const sep = "| " + page.columns.map(() => "---").join(" | ") + " |";
  const body = page.rows.map((r) => "| " + r.map(esc).join(" | ") + " |");
  return [header, sep, ...body].join("\n");
}

export function singleTableFromSelect(sql: string): string | null {
  const cleaned = sql.trim().replace(/;+\s*$/, "");
  if (/\bjoin\b|\bunion\b|\bgroup\s+by\b/i.test(cleaned)) return null;
  const m = cleaned.match(/^select\s+.+?\s+from\s+(?:[`"\[]?[a-zA-Z0-9_]+[`"\]]?\.)?[`"\[]?([a-zA-Z0-9_]+)[`"\]]?(?:\s|$)/i);
  return m ? m[1] : null;
}

export function generateMockValue(colName: string, colType: string, idx: number): string {
  const n = colName.toLowerCase();
  const t = colType.toLowerCase();
  if (/tinyint\(1\)|bool/.test(t) || /^(is_|has_|enabled|active)/.test(n)) return idx % 2 === 0 ? "1" : "0";
  if (/int|serial/.test(t)) return String(100 + idx);
  if (/decimal|numeric|float|double|real/.test(t)) return ((idx + 1) * 12.5).toFixed(2);
  if (/datetime|timestamp/.test(t)) {
    const d = new Date(Date.now() - idx * 3600_000);
    const pad = (x: number) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  if (/^date$/.test(t)) {
    const d = new Date(Date.now() - idx * 86400_000);
    return d.toISOString().slice(0, 10);
  }
  if (/json/.test(t)) return JSON.stringify({ mock: true, seq: idx + 1 });
  if (/email/.test(n)) return `user${idx + 1}@example.com`;
  if (/phone|mobile|tel/.test(n)) return `1380013${String(8000 + idx).slice(-4)}`;
  if (/url|link|avatar/.test(n)) return `https://example.com/item/${idx + 1}`;
  return `${colName}_${idx + 1}`;
}

export function formatUnixTimestamp(val: string): string | null {
  const s = val.trim();
  if (!/^\d{10}(\d{3})?$/.test(s)) return null;
  const ms = s.length === 10 ? Number(s) * 1000 : Number(s);
  if (ms < 946684800000 || ms > 4102444800000) return null; // 2000-01-01 ~ 2100-01-01
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function tryDecodeBase64Text(val: string): string | null {
  const s = val.trim();
  if (s.length < 4 || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  try {
    const bytes = decodeBase64Bytes(s);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function tryDecodeUrlText(val: string): string | null {
  if (!/%[0-9A-Fa-f]{2}/.test(val)) return null;
  try {
    const decoded = decodeURIComponent(val);
    return decoded !== val ? decoded : null;
  } catch {
    return null;
  }
}

export function resultTsv(page: { columns: string[]; rows: (string | null)[][] }): string {
  const clean = (v: string | null) => (v ?? "").replace(/[\t\r\n]+/g, " ");
  return [
    page.columns.map(clean).join("\t"),
    ...page.rows.map((r) => r.map(clean).join("\t")),
  ].join("\n");
}
