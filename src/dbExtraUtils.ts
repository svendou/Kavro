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
