import { useEffect, useRef, useState } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { message, request } from "./data";
import { Modal } from "./ui";

const editorTheme = (dark: boolean) => EditorView.theme({
  "&": { color: "var(--text)", backgroundColor: "var(--recess)" },
  ".cm-scroller": { fontFamily: "var(--font-code)" },
  ".cm-gutters": { color: "var(--muted)", backgroundColor: "var(--surface-toolbar)", borderColor: "var(--edge)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--surface-selected)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
}, { dark });

export type EditFile = { session: string; directory: string; name: string; previous: string };

const languages = [
  { name: "JSON", matches: /\.json$/i, mode: () => json() },
  { name: "Python", matches: /\.(py|pyw|pyi)$/i, mode: () => python() },
  { name: "Java", matches: /\.java$/i, mode: () => java() },
  { name: "TypeScript", matches: /\.(ts|mts|cts|tsx)$/i, mode: (name: string) => javascript({ typescript: true, jsx: /\.tsx$/i.test(name) }) },
  { name: "JavaScript", matches: /\.(js|mjs|cjs|jsx)$/i, mode: (name: string) => javascript({ jsx: /\.jsx$/i.test(name) }) },
  { name: "HTML", matches: /\.(html?|xhtml)$/i, mode: () => html() },
  { name: "CSS", matches: /\.css$/i, mode: () => css() },
  { name: "XML", matches: /\.(xml|xsd|svg|plist|xsl)$/i, mode: () => xml() },
  { name: "C / C++", matches: /\.(c|h|cc|cpp|cxx|hh|hpp|hxx)$/i, mode: () => cpp() },
  { name: "Rust", matches: /\.rs$/i, mode: () => rust() },
  { name: "SQL", matches: /\.sql$/i, mode: () => sql() },
  { name: "Markdown", matches: /\.(md|markdown)$/i, mode: () => markdown() },
  { name: "YAML", matches: /\.ya?ml$/i, mode: () => yaml() },
  { name: "TOML", matches: /\.toml$/i, mode: () => StreamLanguage.define(toml) },
  { name: "Shell", matches: /(?:\.(?:sh|bash|zsh)|^\.(?:bashrc|bash_profile|zshrc|zprofile|profile))$/i, mode: () => StreamLanguage.define(shell) },
  { name: "Dockerfile", matches: /^(?:dockerfile|containerfile)(?:\.|$)/i, mode: () => StreamLanguage.define(dockerFile) },
  { name: "配置文件", matches: /(?:\.(?:ini|properties)$|^\.env(?:\.|$))/i, mode: () => StreamLanguage.define(properties) },
];

function languageFor({ name, directory }: EditFile) {
  const language = languages.find(({ matches }) => matches.test(name));
  if (language) return { name: language.name, extension: language.mode(name) };
  if (/\.conf$/i.test(name) && (/^nginx/i.test(name) || /(?:^|\/)nginx(?:\/|$)/.test(directory))) {
    return { name: "Nginx", extension: StreamLanguage.define(nginx) };
  }
  return { name: "纯文本", extension: [] };
}

export function FileEditor({ file, dismiss, saved, dark }: {
  file: EditFile; dark: boolean; dismiss: () => void; saved: () => void;
}) {
  const language = languageFor(file);
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const previous = useRef(file.previous);
  const [savedAt, setSavedAt] = useState("");
  const [changed, setChanged] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!root.current) return;
    const view = new EditorView({
      parent: root.current,
      doc: file.previous,
      extensions: [basicSetup, editorTheme(dark), syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle), language.extension, EditorView.contentAttributes.of({ "aria-label": "远端文本内容" }),
        Prec.highest(keymap.of([{ key: "Mod-s", run: () => { void save(); return true; }, preventDefault: true }])),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            setChanged(update.state.doc.toString() !== previous.current.replaceAll("\r\n", "\n"));
            setSavedAt("");
          }
        })],
    });
    editor.current = view;
    view.focus();
    return () => { view.destroy(); editor.current = null; };
  }, [file.previous]);
  function close() {
    if (busy) return;
    if (changed && !confirm) {
      setConfirm(true);
      return;
    }
    dismiss();
  }
  async function save() {
    if (!editor.current || saving.current) return;
    const normalized = editor.current.state.doc.toString();
    const baseline = previous.current;
    const text = baseline.includes("\r\n") && !baseline.replaceAll("\r\n", "").includes("\n")
      ? normalized.replaceAll("\n", "\r\n") : normalized;
    if (text === baseline) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await request("save_remote_text", { id: file.session, directory: file.directory, name: file.name, previous: baseline, text });
      previous.current = text;
      const stillChanged = editor.current?.state.doc.toString() !== normalized;
      setChanged(stillChanged);
      setConfirm(false);
      if (!stillChanged) setSavedAt(new Date().toLocaleTimeString("zh-CN"));
      saved();
    } catch (error) {
      setError(message(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <Modal size="editor" title={"远端编辑 · " + file.name} dismiss={close}>
    <div className="editor-shell">
      <div className="editor-meta">
        <p className="muted mono editor-path" title={file.directory}>{file.directory}</p>
        <span className="muted">{language.name}</span>
      </div>
      <div ref={root} className="file-editor" />
      {error && <p className="inline-error" role="alert">{error}</p>}
      {confirm && <p className="warning-box" role="status">还有未保存的修改。</p>}
    </div>
    <footer className="dialog-actions">
      <p className="editor-saved muted" role="status">{savedAt && `已保存 ${savedAt}`}</p>
      {confirm && <button className="pill" onClick={() => setConfirm(false)}>继续编辑</button>}
      <button className={confirm ? "pill danger" : "pill"} disabled={busy} onClick={close}>{confirm ? "放弃修改" : "关闭"}</button>
      <button className="pill primary" disabled={busy || !changed} onClick={() => void save()}>{busy ? "正在保存…" : "保存到远端"}</button>
    </footer>
  </Modal>;
}
