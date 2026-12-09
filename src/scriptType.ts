export const scriptTypes = [
  { value: "sh", label: "Shell (.sh)" },
  { value: "bash", label: "Bash (.sh / .bash)" },
  { value: "python3", label: "Python (.py)" },
  { value: "javascript", label: "JavaScript (.js)" },
  { value: "java", label: "Java (.java)" },
  { value: "yaml", label: "YAML (.yaml / .yml)" },
  { value: "json", label: "JSON (.json)" },
  { value: "sql", label: "通用 SQL (.sql)" },
  { value: "mysql", label: "MySQL / MariaDB (.sql)" },
  { value: "postgresql", label: "PostgreSQL (.sql)" },
  { value: "sqlite", label: "SQLite (.sql)" },
  { value: "mssql", label: "SQL Server (.sql)" },
  { value: "text", label: "纯文本 (.txt)" },
] as const;

export type ScriptType = typeof scriptTypes[number]["value"];
export type SqlScriptType = "sql" | "mysql" | "postgresql" | "sqlite" | "mssql";

export function isSqlScriptType(type?: ScriptType): type is SqlScriptType {
  return type === "sql" || type === "mysql" || type === "postgresql" || type === "sqlite" || type === "mssql";
}

export const scriptTypeOptions = [{ value: "auto", label: "自动识别" }, ...scriptTypes] as const;

const extensions: Record<string, ScriptType> = {
  sh: "sh", bash: "bash", py: "python3", js: "javascript", mjs: "javascript", cjs: "javascript", java: "java", yaml: "yaml", yml: "yaml", json: "json", txt: "text", sql: "sql",
};

const suffixes: Record<ScriptType, string> = {
  sh: ".sh", bash: ".sh", python3: ".py", javascript: ".js", java: ".java", yaml: ".yaml", json: ".json", text: ".txt",
  sql: ".sql", mysql: ".sql", postgresql: ".sql", sqlite: ".sql", mssql: ".sql",
};

export function scriptFilename(name: string, type: ScriptType) {
  const base = name.trim();
  const extension = /\.([a-z0-9]+)$/i.exec(base)?.[1].toLowerCase();
  if (!base) return "";
  const existing = extension && Object.hasOwn(extensions, extension) ? extensions[extension] : undefined;
  if (existing === type || (existing === "sql" && isSqlScriptType(type)) || (existing === "sh" || existing === "bash") && (type === "sh" || type === "bash")) return base;
  return (existing && extension ? base.slice(0, -extension.length - 1) : base) + suffixes[type];
}

export function stagedScriptFilename(name: string, type: ScriptType) {
  const safe = name.replace(/[\\/:"*?<>|\x00-\x1f\x7f-\x9f\u2028\u2029]/g, "-").trim();
  const encoder = new TextEncoder();
  const filename = scriptFilename(safe || "script", type);
  if (encoder.encode(filename).length <= 200) return filename;
  return scriptFilename(Array.from(safe).slice(0, 40).join("").replace(/\.+$/, "") || "script", type);
}

export function normalizeScript(text: string) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function scriptInterpreter(type?: ScriptType) {
  return type === "sh" || type === "bash" || type === "python3" ? type : undefined;
}

export function detectScriptType(name: string, source: string): ScriptType {
  const text = source.trimStart();
  if (text.startsWith("#!")) {
    const [path, ...args] = text.slice(2).split(/\r?\n/, 1)[0].trim().split(/\s+/);
    const program = path.split("/").at(-1);
    const interpreter = program === "env" ? args.find((arg) => !arg.startsWith("-") && !arg.includes("=")) : program;
    if (interpreter && /^python(?:3(?:\.\d+)?)?$/.test(interpreter)) return "python3";
    if (interpreter === "node" || interpreter === "nodejs") return "javascript";
    if (interpreter === "bash") return "bash";
    if (interpreter && /^(?:sh|dash|ash)$/.test(interpreter)) return "sh";
    return "text";
  }
  const extension = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1].toLowerCase();
  const bash = /^[ \t]*(?:\[\[|declare\b|mapfile\b|shopt\b|\w+\+?=\()/m;
  if (extension === "sh" && bash.test(text)) return "bash";
  if (extension && extension !== "txt" && extension !== "sql" && Object.hasOwn(extensions, extension)) {
    return extensions[extension];
  }
  const statement = text.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");
  if (extension !== "sql" && /^select[ \t]+\w+\b/i.test(statement)
      && /(?:;|\r?\n)[ \t]*(?:#[^\n]*\n[ \t]*)*do\b/.test(statement)) return "bash";
  if (extension === "sql" || /^(?:(?:CREATE(?:\s+OR\s+REPLACE)?|ALTER|DROP|TRUNCATE)\s+(?:(?:TEMPORARY|VIRTUAL)\s+)?(?:TABLE|DATABASE|SCHEMA|INDEX|VIEW|TRIGGER|PROCEDURE|FUNCTION)\b|SELECT\s+\S|(?:INSERT|REPLACE)\s+INTO\b|SHOW\s+(?:FULL\s+)?(?:TABLES|COLUMNS|DATABASES|SCHEMAS|INDEX|STATUS|VARIABLES|CREATE)\b|(?:EXPLAIN(?:\s+ANALYZE)?\s+(?:SELECT|WITH|UPDATE|INSERT|DELETE)|DESC(?:RIBE)?\s+\S+)\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b|WITH\s+[\w"]+\s+AS\s*\(|PRAGMA\s+\w+|DELIMITER\s+\S|(?:START\s+TRANSACTION|BEGIN(?:\s+TRANSACTION)?|COMMIT|ROLLBACK)\s*;)/i.test(statement)) {
    if (/\bENGINE\s*=|\bAUTO_INCREMENT\b|^DELIMITER\s+/im.test(statement)) return "mysql";
    if (/\bSERIAL\b|::[a-z]|\bLANGUAGE\s+plpgsql\b/i.test(statement)) return "postgresql";
    if (/^PRAGMA\b|\bWITHOUT\s+ROWID\b/im.test(statement)) return "sqlite";
    if (/^\s*GO\s*$|\bIDENTITY\s*\(/im.test(statement)) return "mssql";
    return "sql";
  }
  if (extension === "txt") return "text";
  if (/^[\[{]/.test(text)) {
    try { JSON.parse(text); return "json"; } catch { /* The source may be shell, Python, or YAML. */ }
  }
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() && !line.trimStart().startsWith("#"))?.trimStart() ?? "";
  const codeLine = statement.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "").split("\n", 1)[0];
  if (/^(?:package\s+[\w.]+\s*;|import\s+(?:java|javax)\.|(?:(?:public|final|abstract)\s+)*(?:class|interface|record|enum)\s+\w+[^{:\n]*(?:\{|$))/.test(codeLine)) return "java";
  if (/^(?:(?:const|let|var)\s+[\w$]+\s*=|(?:export\s+)?(?:async\s+)?function\b|import\s+.+\s+from\s+["']|(?:console|document|window)\.\w+\s*\()/.test(codeLine)) return "javascript";
  const python = /^[ \t]*(?:from\s+[\w.]+\s+import\b|import\s+[\w.]+[ \t]*(?:,|$)|(?:async\s+)?(?:def|class)\s+\w+[^\n]*:[ \t]*$|print[ \t]*\()/m;
  if (python.test(firstLine) || /^(?:if|elif|else|for|while|try|except|with)\b.*:\s*$/.test(firstLine)) return "python3";
  if (/^(?:---(?:\s|$)|(?:[^:\s][^:\n]*|-\s+[^:\n]+):(?:[ \t]|$)|-\s+\S)/.test(firstLine)) return "yaml";
  if (python.test(text)) return "python3";
  if (bash.test(text)) return "bash";
  if (/^[ \t]*(?:(?:echo|printf|cd|export|set|read|trap|if|for|while|case|exec|ls|cat|mkdir|docker|kubectl|systemctl|uname|df|du|free|uptime|grep|sed|awk|find|tail|head|date|chmod|curl|git)(?:[ \t]|$)|\w+=\S)/m.test(text)) return "sh";
  return "text";
}
