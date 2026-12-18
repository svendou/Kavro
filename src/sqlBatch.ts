function topLevel(sql: string) {
  const words: string[] = [];
  const tokens = sql.matchAll(
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\x60(?:\x60\x60|[^\x60])*\x60|(\$[a-z_0-9]*\$)[\s\S]*?\1|[()]|[a-z_][a-z_0-9]*/gi,
  );
  let depth = 0;
  for (const [token] of tokens) {
    if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (!depth && /^[a-z_]/i.test(token)) words.push(token.toLowerCase());
  }
  return words;
}
export function sqlAction(sql: string) {
  const words = topLevel(sql);
  const op =
    words[0] === "with"
      ? words.find((w) => ["insert", "update", "delete", "select", "merge"].includes(w))
      : words[0];
  return {
    write: !!op && !["select", "explain", "show", "desc", "describe", "pragma"].includes(op),
    danger:
      op === "drop" ||
      op === "truncate" ||
      (["update", "delete"].includes(op ?? "") && !words.includes("where")),
  };
}

export function statements(sql: string) {
  let start = 0,
    quote = "",
    line = false,
    depth = 0;
  const items: string[] = [];
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i],
      next = sql[i + 1];
    if (line) {
      if (c === "\n") line = false;
      continue;
    }
    if (depth) {
      if (c === "*" && next === "/") {
        depth--;
        i++;
      }
      continue;
    }
    if (quote) {
      if (sql.startsWith(quote, i)) {
        if (quote.length === 1 && next === quote) i++;
        else {
          i += quote.length - 1;
          quote = "";
        }
      }
      continue;
    }
    if (c === "-" && next === "-") {
      line = true;
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      depth++;
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c.charCodeAt(0) === 96) quote = c;
    if (c === "$") {
      const delimiter = sql.slice(i).match(/^\$(?:[a-z_][a-z0-9_]*)?\$/i)?.[0];
      if (delimiter) {
        quote = delimiter;
        i += delimiter.length - 1;
      }
    }
    if (c === ";") {
      items.push(sql.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || depth) throw Error("SQL 字符串或注释未闭合");
  const batch = [...items, sql.slice(start).trim()].filter(Boolean);
  if (
    batch.some((item) =>
      /^(?:use|set|begin|start|commit|rollback|savepoint|release|reset|discard)\b/i.test(
        item.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, ""),
      ),
    )
  )
    throw Error("不支持跨语句切换会话、事务或目标库");
  return batch;
}
