import { EditorView } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import type { SqlScriptType } from "./scriptType";

export async function loadSqlLanguage(type: SqlScriptType = "sql") {
  const { sql, StandardSQL, MySQL, PostgreSQL, SQLite, MSSQL } = await import("@codemirror/lang-sql");
  return sql({ dialect: { sql: StandardSQL, mysql: MySQL, postgresql: PostgreSQL, sqlite: SQLite, mssql: MSSQL }[type] });
}

export const editorTheme = (dark: boolean) => EditorView.theme({
  "&": { color: "var(--text)", backgroundColor: "var(--recess)" },
  ".cm-scroller": { fontFamily: "var(--font-code)" },
  ".cm-gutters": { color: "var(--muted)", backgroundColor: "var(--surface-toolbar)", borderColor: "var(--edge)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--surface-selected)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
}, { dark });

const languages = [
  { name: "JSON", matches: /\.json$/i, load: () => import("@codemirror/lang-json").then(({ json }) => json()) },
  { name: "Python", matches: /\.(py|pyw|pyi)$/i, load: () => import("@codemirror/lang-python").then(({ python }) => python()) },
  { name: "Java", matches: /\.java$/i, load: () => import("@codemirror/lang-java").then(({ java }) => java()) },
  { name: "TypeScript", matches: /\.(ts|mts|cts|tsx)$/i, load: (name: string) => import("@codemirror/lang-javascript").then(({ javascript }) => javascript({ typescript: true, jsx: /\.tsx$/i.test(name) })) },
  { name: "JavaScript", matches: /\.(js|mjs|cjs|jsx)$/i, load: (name: string) => import("@codemirror/lang-javascript").then(({ javascript }) => javascript({ jsx: /\.jsx$/i.test(name) })) },
  { name: "HTML", matches: /\.(html?|xhtml)$/i, load: () => import("@codemirror/lang-html").then(({ html }) => html()) },
  { name: "CSS", matches: /\.css$/i, load: () => import("@codemirror/lang-css").then(({ css }) => css()) },
  { name: "XML", matches: /\.(xml|xsd|svg|plist|xsl)$/i, load: () => import("@codemirror/lang-xml").then(({ xml }) => xml()) },
  { name: "C / C++", matches: /\.(c|h|cc|cpp|cxx|hh|hpp|hxx)$/i, load: () => import("@codemirror/lang-cpp").then(({ cpp }) => cpp()) },
  { name: "Rust", matches: /\.rs$/i, load: () => import("@codemirror/lang-rust").then(({ rust }) => rust()) },
  { name: "SQL", matches: /\.sql$/i, load: () => loadSqlLanguage() },
  { name: "Markdown", matches: /\.(md|markdown)$/i, load: () => import("@codemirror/lang-markdown").then(({ markdown }) => markdown()) },
  { name: "YAML", matches: /\.ya?ml$/i, load: () => import("@codemirror/lang-yaml").then(({ yaml }) => yaml()) },
  { name: "TOML", matches: /\.toml$/i, load: () => import("@codemirror/legacy-modes/mode/toml").then(({ toml }) => StreamLanguage.define(toml)) },
  { name: "Shell", matches: /(?:\.(?:sh|bash|zsh)|^\.(?:bashrc|bash_profile|zshrc|zprofile|profile))$/i, load: () => import("@codemirror/legacy-modes/mode/shell").then(({ shell }) => StreamLanguage.define(shell)) },
  { name: "Dockerfile", matches: /^(?:dockerfile|containerfile)(?:\.|$)/i, load: () => import("@codemirror/legacy-modes/mode/dockerfile").then(({ dockerFile }) => StreamLanguage.define(dockerFile)) },
  { name: "配置文件", matches: /(?:\.(?:ini|properties)$|^\.env(?:\.|$))/i, load: () => import("@codemirror/legacy-modes/mode/properties").then(({ properties }) => StreamLanguage.define(properties)) },
];

export function languageForFile(name: string, directory = ""): { name: string; load?: () => Promise<Extension> } {
  const language = languages.find(({ matches }) => matches.test(name));
  if (language) return { name: language.name, load: () => language.load(name) };
  if (/^nginx.*\.conf$/i.test(name) || /(?:^|\/)nginx(?:\/|$)/.test(directory)) {
    return { name: "Nginx", load: () => import("@codemirror/legacy-modes/mode/nginx").then(({ nginx }) => StreamLanguage.define(nginx)) };
  }
  return { name: "纯文本" };
}
