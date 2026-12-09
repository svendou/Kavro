export const scriptTypes = [
  { value: "sh", label: "Shell (.sh)" },
  { value: "bash", label: "Bash (.sh / .bash)" },
  { value: "python3", label: "Python (.py)" },
  { value: "yaml", label: "YAML (.yaml / .yml)" },
  { value: "json", label: "JSON (.json)" },
  { value: "text", label: "纯文本 (.txt)" },
] as const;

export type ScriptType = typeof scriptTypes[number]["value"];

const extensions: Record<string, ScriptType> = {
  sh: "sh", bash: "bash", py: "python3", yaml: "yaml", yml: "yaml", json: "json", txt: "text",
};

const suffixes: Record<ScriptType, string> = {
  sh: ".sh", bash: ".sh", python3: ".py", yaml: ".yaml", json: ".json", text: ".txt",
};

export function scriptFilename(name: string, type: ScriptType) {
  const base = name.trim();
  const extension = /\.([a-z0-9]+)$/i.exec(base)?.[1].toLowerCase();
  if (!base) return "";
  const existing = extension && Object.hasOwn(extensions, extension) ? extensions[extension] : undefined;
  if (existing === type || (existing === "sh" || existing === "bash") && (type === "sh" || type === "bash")) return base;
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
    if (interpreter === "bash") return "bash";
    if (interpreter && /^(?:sh|dash|ash)$/.test(interpreter)) return "sh";
    return "text";
  }
  const extension = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1].toLowerCase();
  const bash = /^[ \t]*(?:\[\[|declare\b|mapfile\b|shopt\b|\w+\+?=\()/m;
  if (extension === "sh" && bash.test(text)) return "bash";
  if (extension && Object.hasOwn(extensions, extension)) return extensions[extension];
  if (/^[\[{]/.test(text)) {
    try { JSON.parse(text); return "json"; } catch { /* The source may be shell, Python, or YAML. */ }
  }
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() && !line.trimStart().startsWith("#"))?.trimStart() ?? "";
  const python = /^[ \t]*(?:from\s+[\w.]+\s+import\b|import\s+[\w.]+[ \t]*(?:,|$)|(?:async\s+)?(?:def|class)\s+\w+[^\n]*:[ \t]*$|print[ \t]*\()/m;
  if (python.test(firstLine) || /^(?:if|elif|else|for|while|try|except|with)\b.*:\s*$/.test(firstLine)) return "python3";
  if (/^(?:---(?:\s|$)|(?:[^:\s][^:\n]*|-\s+[^:\n]+):(?:[ \t]|$)|-\s+\S)/.test(firstLine)) return "yaml";
  if (python.test(text)) return "python3";
  if (bash.test(text)) return "bash";
  if (/^[ \t]*(?:(?:echo|printf|cd|export|set|read|trap|if|for|while|case|exec|ls|cat|mkdir|docker|kubectl|systemctl|uname|df|du|free|uptime|grep|sed|awk|find|tail|head|date|chmod|curl|git)(?:[ \t]|$)|\w+=\S)/m.test(text)) return "sh";
  return "text";
}
