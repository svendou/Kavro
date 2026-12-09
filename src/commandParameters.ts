const pattern = /\{\{\s*([\p{L}_][\p{L}\p{N}_-]{0,39})\s*\}\}/gu;
export const quoteCommandArgument = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export function scriptCommand(interpreter: "sh" | "bash" | "python3", source: string) {
  const encoded = source.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\t", "\\t");
  // The sentinel preserves trailing newlines during shell command substitution.
  const launcher = 'script=$(printf "%b." "$2"); exec "$1" -c "${script%.}"';
  return "sh -c " + quoteCommandArgument(launcher) + " sh " + interpreter + " " + quoteCommandArgument(encoded);
}

export function commandParameters(text: string) {
  return [...new Set(Array.from(text.matchAll(pattern), (match) => match[1]))];
}

export function renderCommand(text: string, values: Record<string, string>) {
  let state = "";
  let from = 0;
  let result = "";
  for (const match of text.matchAll(pattern)) {
    const part = text.slice(from, match.index);
    for (let index = 0; index < part.length; index++) {
      const char = part[index];
      if (char === "\\" && state !== "'") { index++; continue; }
      if (char === state) state = "";
      else if (!state && (char === "'" || char === '"')) state = char;
    }
    const value = Object.hasOwn(values, match[1]) ? values[match[1]] : undefined;
    if (value === undefined || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)) throw new Error("参数必须是单行文本");
    const replacement = state === "'" ? value.replaceAll("'", "'\\''")
      : state === '"' ? value.replace(/[\\$"\x60]/g, "\\$&") : quoteCommandArgument(value);
    result += part + replacement;
    from = match.index + match[0].length;
  }
  return result + text.slice(from);
}
