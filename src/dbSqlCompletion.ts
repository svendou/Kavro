export type SqlCompletionOption = {
  label: string;
  type: "keyword" | "class" | "property" | "function" | "text";
  detail?: string;
  apply?: string;
  boost?: number;
};

export type SqlCompletionResult = {
  from: number;
  options: SqlCompletionOption[];
  validFor?: RegExp;
};

export type SqlClauseContext = "table" | "column" | "statement" | "general";

const SKIP_ALIASES = new Set([
  "where", "on", "set", "left", "right", "inner", "outer", "cross", "full",
  "join", "group", "order", "limit", "offset", "union", "having", "values",
  "into", "from", "select", "and", "or", "as", "using", "returning", "for",
]);

const STATEMENT_KEYWORDS: { label: string; apply?: string; detail: string; boost: number; type?: SqlCompletionOption["type"] }[] = [
  { label: "SELECT", detail: "查询", boost: 99 },
  { label: "SELECT * FROM ", apply: "SELECT * FROM ", detail: "查询片段", boost: 96, type: "text" },
  { label: "SELECT COUNT(*) FROM ", apply: "SELECT COUNT(*) FROM ", detail: "统计片段", boost: 91, type: "text" },
  { label: "INSERT INTO ", apply: "INSERT INTO ", detail: "插入片段", boost: 93, type: "text" },
  { label: "UPDATE", detail: "更新", boost: 92 },
  { label: "DELETE FROM ", apply: "DELETE FROM ", detail: "删除片段", boost: 90, type: "text" },
  { label: "WITH", detail: "CTE 查询", boost: 86 },
  { label: "SHOW TABLES", detail: "查看表", boost: 84, type: "text" },
  { label: "SHOW CREATE TABLE ", apply: "SHOW CREATE TABLE ", detail: "建表语句", boost: 80, type: "text" },
  { label: "CREATE TABLE ", apply: "CREATE TABLE ", detail: "建表", boost: 82, type: "text" },
  { label: "ALTER TABLE ", apply: "ALTER TABLE ", detail: "改表", boost: 79, type: "text" },
  { label: "DROP TABLE ", apply: "DROP TABLE ", detail: "删表", boost: 74, type: "text" },
  { label: "EXPLAIN", detail: "执行计划", boost: 78 },
  { label: "DESCRIBE", detail: "表结构", boost: 76 },
  { label: "SET", detail: "设置", boost: 72 },
  { label: "TRUNCATE TABLE ", apply: "TRUNCATE TABLE ", detail: "清空表", boost: 68, type: "text" },
  { label: "BEGIN", detail: "开启事务", boost: 66 },
  { label: "COMMIT", detail: "提交事务", boost: 66 },
  { label: "ROLLBACK", detail: "回滚事务", boost: 66 },
];

const CLAUSE_KEYWORDS: { label: string; apply?: string; detail: string; boost: number }[] = [
  { label: "FROM", detail: "关键字", boost: 95 },
  { label: "WHERE", detail: "关键字", boost: 94 },
  { label: "AND", detail: "关键字", boost: 91 },
  { label: "OR", detail: "关键字", boost: 89 },
  { label: "ORDER BY ", apply: "ORDER BY ", detail: "排序", boost: 90 },
  { label: "GROUP BY ", apply: "GROUP BY ", detail: "分组", boost: 89 },
  { label: "LIMIT", detail: "分页", boost: 88 },
  { label: "OFFSET", detail: "偏移", boost: 80 },
  { label: "LEFT JOIN ", apply: "LEFT JOIN ", detail: "左连接", boost: 88 },
  { label: "INNER JOIN ", apply: "INNER JOIN ", detail: "内连接", boost: 85 },
  { label: "RIGHT JOIN ", apply: "RIGHT JOIN ", detail: "右连接", boost: 78 },
  { label: "JOIN", detail: "连接", boost: 84 },
  { label: "ON", detail: "连接条件", boost: 86 },
  { label: "AS", detail: "别名", boost: 84 },
  { label: "IN", detail: "集合匹配", boost: 85 },
  { label: "NOT IN", detail: "排除集合", boost: 81 },
  { label: "LIKE", detail: "模糊匹配", boost: 84 },
  { label: "BETWEEN", detail: "区间", boost: 80 },
  { label: "IS NULL", detail: "为空", boost: 83 },
  { label: "IS NOT NULL", detail: "非空", boost: 83 },
  { label: "DISTINCT", detail: "去重", boost: 84 },
  { label: "HAVING", detail: "分组过滤", boost: 82 },
  { label: "DESC", detail: "降序", boost: 83 },
  { label: "ASC", detail: "升序", boost: 81 },
  { label: "SET", detail: "赋值", boost: 83 },
  { label: "VALUES", detail: "插入值", boost: 82 },
  { label: "UNION ALL", detail: "合并结果", boost: 78 },
  { label: "UNION", detail: "去重合并", boost: 76 },
  { label: "CASE WHEN ", apply: "CASE WHEN ", detail: "条件分支", boost: 78 },
  { label: "THEN", detail: "关键字", boost: 72 },
  { label: "ELSE", detail: "关键字", boost: 72 },
  { label: "END", detail: "关键字", boost: 72 },
  { label: "EXISTS", detail: "存在判断", boost: 76 },
  { label: "NOT", detail: "取反", boost: 75 },
  { label: "NULL", detail: "空值", boost: 74 },
  { label: "TRUE", detail: "布尔真", boost: 70 },
  { label: "FALSE", detail: "布尔假", boost: 70 },
  { label: "INTO", detail: "关键字", boost: 76 },
  { label: "RETURNING", detail: "返回列", boost: 73 },
  { label: "ON DUPLICATE KEY UPDATE ", apply: "ON DUPLICATE KEY UPDATE ", detail: "冲突更新", boost: 70 },
  { label: "ON CONFLICT", detail: "冲突处理", boost: 70 },
];

const SQL_FUNCTIONS: { label: string; apply: string; detail: string; boost: number }[] = [
  { label: "COUNT()", apply: "COUNT(", detail: "计数", boost: 86 },
  { label: "SUM()", apply: "SUM(", detail: "求和", boost: 84 },
  { label: "AVG()", apply: "AVG(", detail: "平均值", boost: 82 },
  { label: "MAX()", apply: "MAX(", detail: "最大值", boost: 83 },
  { label: "MIN()", apply: "MIN(", detail: "最小值", boost: 83 },
  { label: "COALESCE()", apply: "COALESCE(", detail: "首个非空", boost: 81 },
  { label: "IFNULL()", apply: "IFNULL(", detail: "空值替换", boost: 80 },
  { label: "CONCAT()", apply: "CONCAT(", detail: "拼接字符串", boost: 79 },
  { label: "NOW()", apply: "NOW()", detail: "当前时间", boost: 82 },
  { label: "CURRENT_TIMESTAMP", apply: "CURRENT_TIMESTAMP", detail: "当前时间戳", boost: 76 },
  { label: "DATE_FORMAT()", apply: "DATE_FORMAT(", detail: "日期格式化", boost: 77 },
  { label: "ROUND()", apply: "ROUND(", detail: "四舍五入", boost: 76 },
  { label: "LOWER()", apply: "LOWER(", detail: "转小写", boost: 75 },
  { label: "UPPER()", apply: "UPPER(", detail: "转大写", boost: 75 },
  { label: "TRIM()", apply: "TRIM(", detail: "去首尾空格", boost: 74 },
  { label: "SUBSTRING()", apply: "SUBSTRING(", detail: "截取子串", boost: 73 },
  { label: "CAST()", apply: "CAST(", detail: "类型转换", boost: 74 },
  { label: "JSON_EXTRACT()", apply: "JSON_EXTRACT(", detail: "提取 JSON", boost: 72 },
];

export function isInsideStringOrComment(text: string): boolean {
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i++; }
      continue;
    }
    if (inSingle) {
      if (ch === "\\" && next !== undefined) { i++; continue; }
      if (ch === "'" && next === "'") { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && next !== undefined) { i++; continue; }
      if (ch === '"' && next === '"') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "-" && next === "-") { inLineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i++; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
  }
  return inSingle || inDouble || inLineComment || inBlockComment;
}

export function extractSqlAliases(doc: string): { aliases: Record<string, string>; tables: string[] } {
  const aliases: Record<string, string> = {};
  const tables: string[] = [];
  const seen = new Set<string>();
  const rx = /\b(?:from|join|update|into)\s+(?:[`"\[]?[a-zA-Z0-9_]+[`"\]]?\.)?[`"\[]?([a-zA-Z0-9_]+)[`"\]]?(?:\s+(?:as\s+)?([a-zA-Z0-9_]+))?/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(doc))) {
    const tbl = m[1];
    if (tbl && !seen.has(tbl.toLowerCase())) {
      seen.add(tbl.toLowerCase());
      tables.push(tbl);
    }
    const alias = m[2];
    if (alias && !SKIP_ALIASES.has(alias.toLowerCase())) {
      aliases[alias.toLowerCase()] = tbl;
    }
  }
  return { aliases, tables };
}

export function currentStatementSlice(doc: string, pos: number): { text: string; offset: number } {
  let start = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < doc.length; i++) {
    const ch = doc[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ";" && !inSingle && !inDouble) {
      if (pos <= i) return { text: doc.slice(start, i), offset: start };
      start = i + 1;
    }
  }
  return { text: doc.slice(start), offset: start };
}

export function detectSqlClause(beforeCursor: string): SqlClauseContext {
  // Strip trailing partial identifier being typed
  const trimmed = beforeCursor.replace(/[a-zA-Z0-9_]*$/, "").trimEnd();
  if (!trimmed) return "statement";
  // Check immediate table-expecting keywords at the end
  if (/\b(?:from|join|into|update|table|truncate|describe|desc)\s*$/i.test(trimmed)) {
    return "table";
  }
  // Check the latest major SQL keyword
  const matches = Array.from(trimmed.matchAll(/\b(select|from|join|where|and|or|on|set|having|order\s+by|group\s+by|into|update|values|limit)\b/gi));
  if (!matches.length) return "statement";
  const last = matches[matches.length - 1][1].toLowerCase().replace(/\s+/g, " ");
  if (last === "from" || last === "join" || last === "into" || last === "update") {
    // If there is already a table name after FROM/JOIN and a comma, still expecting table
    if (/,\s*$/.test(trimmed)) return "table";
    return "general";
  }
  if (["select", "where", "and", "or", "on", "set", "having", "order by", "group by"].includes(last)) {
    return "column";
  }
  return "general";
}

function findSchemaKey(schema: Record<string, string[]>, name: string): string | undefined {
  if (name in schema) return name;
  const lower = name.toLowerCase();
  return Object.keys(schema).find((k) => k.toLowerCase() === lower);
}

export function buildSqlCompletions(
  doc: string,
  pos: number,
  schema: Record<string, string[]> | undefined,
  explicit: boolean,
): SqlCompletionResult | null {
  const stmt = currentStatementSlice(doc, pos);
  const beforeStmt = doc.slice(stmt.offset, pos);
  if (isInsideStringOrComment(beforeStmt)) return null;

  // 1. Dot completion: alias.col or table.col
  const dotMatch = beforeStmt.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]*)$/);
  if (dotMatch && schema) {
    const prefix = dotMatch[1].toLowerCase();
    const { aliases } = extractSqlAliases(stmt.text);
    const resolved = aliases[prefix] ?? findSchemaKey(schema, prefix);
    const schemaKey = resolved ? findSchemaKey(schema, resolved) : undefined;
    const cols = schemaKey ? schema[schemaKey] : undefined;
    if (cols?.length) {
      return {
        from: pos - dotMatch[2].length,
        validFor: /^[a-zA-Z0-9_]*$/,
        options: cols.map((c, idx) => ({
          label: c,
          type: "property",
          detail: schemaKey,
          boost: 99 - Math.min(idx, 30) * 0.1,
        })),
      };
    }
    return null;
  }

  // 2. Word completion
  const wordMatch = beforeStmt.match(/[a-zA-Z_][a-zA-Z0-9_]*$/);
  if (!wordMatch && !explicit) return null;
  const word = wordMatch ? wordMatch[0] : "";
  const from = pos - word.length;
  const clause = detectSqlClause(beforeStmt);
  const { tables: refTables } = extractSqlAliases(stmt.text);

  const options: SqlCompletionOption[] = [];
  const seen = new Set<string>();
  const pushOpt = (opt: SqlCompletionOption) => {
    const key = opt.type + ":" + opt.label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(opt);
  };

  // Tables from schema
  if (schema) {
    const tableBoost = clause === "table" ? 98 : clause === "general" ? 72 : 45;
    for (const table of Object.keys(schema)) {
      pushOpt({ label: table, type: "class", detail: "表", boost: tableBoost });
    }
  }

  // Columns of referenced tables in current statement
  if (schema && refTables.length > 0 && clause !== "table" && clause !== "statement") {
    const colBoost = clause === "column" ? 96 : 75;
    for (const rawTable of refTables) {
      const schemaKey = findSchemaKey(schema, rawTable);
      if (!schemaKey) continue;
      for (const col of schema[schemaKey] ?? []) {
        pushOpt({ label: col, type: "property", detail: schemaKey, boost: colBoost });
      }
    }
  }

  // Statement-level keywords & snippets
  for (const kw of STATEMENT_KEYWORDS) {
    const boost = clause === "statement" ? kw.boost : Math.max(10, kw.boost - 45);
    pushOpt({
      label: kw.label,
      apply: kw.apply,
      type: kw.type ?? "keyword",
      detail: kw.detail,
      boost,
    });
  }

  // Clause keywords
  for (const kw of CLAUSE_KEYWORDS) {
    const boost = clause === "statement" ? Math.max(5, kw.boost - 50) : clause === "table" ? Math.max(5, kw.boost - 35) : kw.boost;
    pushOpt({
      label: kw.label,
      apply: kw.apply,
      type: "keyword",
      detail: kw.detail,
      boost,
    });
  }

  // Common SQL functions
  if (clause !== "table") {
    for (const fn of SQL_FUNCTIONS) {
      const boost = clause === "column" ? fn.boost : Math.max(10, fn.boost - 30);
      pushOpt({
        label: fn.label,
        apply: fn.apply,
        type: "function",
        detail: fn.detail,
        boost,
      });
    }
  }

  return {
    from,
    validFor: /^[a-zA-Z0-9_]*$/,
    options,
  };
}
