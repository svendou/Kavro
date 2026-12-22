export type InlineToken =
  | { kind: "text"; value: string }
  | { kind: "bold"; value: string }
  | { kind: "code"; value: string };

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`)/g;

export function tokenizeInlineMarkdown(text: string): InlineToken[] {
  const parts = text.split(INLINE_TOKEN_RE);
  const tokens: InlineToken[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      tokens.push({ kind: "bold", value: part.slice(2, -2) });
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      tokens.push({ kind: "code", value: part.slice(1, -1) });
    } else {
      tokens.push({ kind: "text", value: part });
    }
  }
  return tokens;
}
