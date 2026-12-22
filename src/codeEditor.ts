import { EditorView,ViewPlugin } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import {oneDarkHighlightStyle} from "@codemirror/theme-one-dark";
import {syntaxHighlighting,defaultHighlightStyle} from "@codemirror/language";
import {Compartment} from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import type { SqlScriptType } from "./scriptType";

export async function loadSqlLanguage(
  type: SqlScriptType = "sql",
  schema?: Record<string, readonly string[]>,
) {
  const { sql, StandardSQL, MySQL, PostgreSQL, SQLite, MSSQL } = await import("@codemirror/lang-sql");
  const dialect = { sql: StandardSQL, mysql: MySQL, postgresql: PostgreSQL, sqlite: SQLite, mssql: MSSQL }[type];
  return sql(schema ? { dialect, schema } : { dialect });
}

export function editorTheme(_initial?:boolean) {
 const theme=new Compartment();
 const palette=()=>{
   const dark=document.documentElement.dataset.theme!=="light";
   return [editorColors(dark),syntaxHighlighting(dark?oneDarkHighlightStyle:defaultHighlightStyle)];
 };
 return [theme.of(palette()),ViewPlugin.define(view=>{
    const observer=new MutationObserver(()=>view.dispatch({effects:theme.reconfigure(palette())}));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return {destroy:()=>observer.disconnect()};
 })];
}
const editorColors = (dark:boolean)=>EditorView.theme({
  "&": { color: "var(--text)", backgroundColor: "var(--recess)" },
  ".cm-scroller": { fontFamily: "var(--font-code)" },
  ".cm-gutters": { color: "var(--muted)", backgroundColor: "var(--surface-toolbar)", borderColor: "var(--edge)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--surface-selected)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
  ".cm-tooltip": {
    border: "1px solid var(--glass-rim, var(--edge))",
    borderRadius: "var(--popup-radius, 10px)",
    backgroundColor: "var(--surface-glass, var(--panel))",
    backdropFilter: "var(--glass-blur, blur(16px))",
    WebkitBackdropFilter: "var(--glass-blur, blur(16px))",
    boxShadow: "var(--glass-bevel, none), var(--glass-shadow, 0 12px 32px rgba(0, 0, 0, .38))",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-code)",
    fontSize: "12.5px",
    padding: "4px",
    minWidth: "230px",
    maxWidth: "380px",
    maxHeight: "260px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "5px 9px",
    borderRadius: "6px",
    color: "var(--text)",
    lineHeight: "1.35",
    transition: "background-color 90ms ease",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--surface-selected)",
    color: "var(--text)",
    boxShadow: "inset 0 0 0 1px var(--accent-border, color-mix(in srgb, var(--accent) 42%, transparent))",
  },
  ".cm-completionLabel": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  ".cm-completionMatchedText": {
    textDecoration: "none",
    color: "var(--accent)",
    fontWeight: "600",
  },
  ".cm-completionDetail": {
    marginLeft: "auto",
    paddingLeft: "14px",
    fontFamily: "var(--font-ui, sans-serif)",
    fontSize: "11px",
    fontStyle: "normal",
    color: "var(--muted)",
    opacity: "0.9",
    whiteSpace: "nowrap",
  },
  ".cm-completionIcon": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "18px",
    height: "18px",
    padding: "0",
    marginRight: "2px",
    borderRadius: "5px",
    fontFamily: "var(--font-ui, sans-serif)",
    fontSize: "10px",
    fontWeight: "700",
    opacity: "1",
    flexShrink: "0",
    backgroundColor: "color-mix(in srgb, var(--muted) 16%, transparent)",
    color: "var(--muted)",
  },
  ".cm-completionIcon::after": { content: "'•'" },
  ".cm-completionIcon-keyword": {
    backgroundColor: dark ? "color-mix(in srgb, #38bdf8 18%, transparent)" : "color-mix(in srgb, #0284c7 14%, transparent)",
    color: dark ? "#38bdf8" : "#0284c7",
  },
  ".cm-completionIcon-keyword::after": { content: "'K'" },
  ".cm-completionIcon-class": {
    backgroundColor: "color-mix(in srgb, var(--good, #22c55e) 18%, transparent)",
    color: "var(--good, #22c55e)",
  },
  ".cm-completionIcon-class::after": { content: "'T'" },
  ".cm-completionIcon-property": {
    backgroundColor: dark ? "color-mix(in srgb, #f59e0b 18%, transparent)" : "color-mix(in srgb, #b45309 14%, transparent)",
    color: dark ? "#f59e0b" : "#b45309",
  },
  ".cm-completionIcon-property::after": { content: "'C'" },
  ".cm-completionIcon-function": {
    backgroundColor: dark ? "color-mix(in srgb, #c084fc 18%, transparent)" : "color-mix(in srgb, #7e22ce 14%, transparent)",
    color: dark ? "#c084fc" : "#7e22ce",
  },
  ".cm-completionIcon-function::after": { content: "'F'" },
  ".cm-completionIcon-text": {
    backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)",
    color: "var(--accent)",
  },
  ".cm-completionIcon-text::after": { content: "'S'" },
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
