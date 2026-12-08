import { useEffect, useRef, useState } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Compartment, Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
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
  { name: "SQL", matches: /\.sql$/i, load: () => import("@codemirror/lang-sql").then(({ sql }) => sql()) },
  { name: "Markdown", matches: /\.(md|markdown)$/i, load: () => import("@codemirror/lang-markdown").then(({ markdown }) => markdown()) },
  { name: "YAML", matches: /\.ya?ml$/i, load: () => import("@codemirror/lang-yaml").then(({ yaml }) => yaml()) },
  { name: "TOML", matches: /\.toml$/i, load: () => import("@codemirror/legacy-modes/mode/toml").then(({ toml }) => StreamLanguage.define(toml)) },
  { name: "Shell", matches: /(?:\.(?:sh|bash|zsh)|^\.(?:bashrc|bash_profile|zshrc|zprofile|profile))$/i, load: () => import("@codemirror/legacy-modes/mode/shell").then(({ shell }) => StreamLanguage.define(shell)) },
  { name: "Dockerfile", matches: /^(?:dockerfile|containerfile)(?:\.|$)/i, load: () => import("@codemirror/legacy-modes/mode/dockerfile").then(({ dockerFile }) => StreamLanguage.define(dockerFile)) },
  { name: "配置文件", matches: /(?:\.(?:ini|properties)$|^\.env(?:\.|$))/i, load: () => import("@codemirror/legacy-modes/mode/properties").then(({ properties }) => StreamLanguage.define(properties)) },
];

function languageFor({ name, directory }: EditFile): { name: string; load?: () => Promise<Extension> } {
  const language = languages.find(({ matches }) => matches.test(name));
  if (language) return { name: language.name, load: () => language.load(name) };
  if (/^nginx.*\.conf$/i.test(name) || /(?:^|\/)nginx(?:\/|$)/.test(directory)) {
    return { name: "Nginx", load: () => import("@codemirror/legacy-modes/mode/nginx").then(({ nginx }) => StreamLanguage.define(nginx)) };
  }
  return { name: "纯文本" };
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
    const syntax = new Compartment();
    const view = new EditorView({
      parent: root.current,
      doc: file.previous,
      extensions: [basicSetup, editorTheme(dark), syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle), syntax.of([]), EditorView.contentAttributes.of({ "aria-label": "远端文本内容" }),
        Prec.highest(keymap.of([{ key: "Mod-s", run: () => { void save(); return true; }, preventDefault: true }])),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            setChanged(update.state.doc.toString() !== previous.current.replaceAll("\r\n", "\n"));
            setSavedAt("");
          }
        })],
    });
    editor.current = view;
    void language.load?.().then((extension) => {
      if (editor.current === view) view.dispatch({ effects: syntax.reconfigure(extension) });
    }).catch(() => {
      if (editor.current === view) setError("无法加载文件语法，仍可编辑文本");
    });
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
