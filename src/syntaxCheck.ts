import { isSqlScriptType } from "./scriptType";
import type { ScriptType, SqlScriptType } from "./scriptType";

type SyntaxResult = { text: string; error: boolean; canContinue?: boolean };

const sqlParsers = {
  sql: () => import("node-sql-parser/build/mysql.js"),
  mysql: () => import("node-sql-parser/build/mysql.js"),
  postgresql: () => import("node-sql-parser/build/postgresql.js"),
  sqlite: () => import("node-sql-parser/build/sqlite.js"),
  mssql: () => import("node-sql-parser/build/transactsql.js"),
} satisfies Record<SqlScriptType, () => Promise<unknown>>;

export async function checkSyntax(type: ScriptType, text: string, firstEditorError: () => Promise<number | null | undefined> | null): Promise<SyntaxResult> {
  if (new TextEncoder().encode(text).length > 1024 * 1024) {
    return { text: "语法检查最多支持 1 MiB 文本。", error: true };
  }
  if (isSqlScriptType(type)) {
    if ((type === "mysql" || type === "sql")
        && /^[ \t]*DELIMITER[ \t]+\S+/im.test(text.replace(/\/\*[\s\S]*?\*\//g, ""))) {
      return { text: "本地解析器无法检查含 DELIMITER 的脚本，请核对后再由 MySQL 客户端执行。", error: true, canContinue: true };
    }
    if (type === "sqlite" && /^\s*PRAGMA\s+(?:\w+\.)?\w+(?:\s*(?:=\s*[\w+-]+|\(\s*(?:[\w+-]+|'(?:[^']|'')*'|"(?:[^"]|"")*")\s*\)))?\s*;?\s*$/i.test(text)) {
      return { text: "SQLite PRAGMA 指令的结构检查通过，参数由 SQLite 检查。", error: false };
    }
    const input = type === "sql"
      ? text.replace(/\bFETCH\s+(?:FIRST|NEXT)\s+(\d+)\s+ROWS?\s+ONLY(?=\s*;?\s*$)/i, "LIMIT $1")
      : text;
    const variants = type === "mysql" ? [sqlParsers.mysql, () => import("node-sql-parser/build/mariadb.js")]
      : type === "sql" ? [sqlParsers.sql, sqlParsers.postgresql, sqlParsers.sqlite] : [sqlParsers[type]];
    let firstErrorLine: number | undefined;
    for (const load of variants) {
      const { default: { Parser } } = await load();
      try {
        new Parser().astify(input);
        return { text: "本地语法检查通过", error: false };
      } catch (error) {
        const location = (error as { location?: { start?: { line?: number } } } | undefined)?.location?.start;
        firstErrorLine ??= location?.line;
      }
    }
    return {
      text: (firstErrorLine ? "第 " + firstErrorLine + " 行附近" : "当前 SQL") + "未通过本地检查，请核对语法和数据库方言。",
      error: true,
      canContinue: true,
    };
  } else {
    if (type === "text" || type === "sh" || type === "bash") {
      return { text: "当前语言仅提供高亮或文本编辑，未做完整语法检查。", error: false };
    }
    const line = await firstEditorError();
    if (line === null) return { text: "暂时无法完成语法检查，请稍后重试。", error: true, canContinue: true };
    if (line !== undefined) return { text: "第 " + line + " 行附近有语法问题。", error: true };
  }
  return { text: "本地语法检查通过", error: false };
}
