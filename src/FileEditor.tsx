import { useEffect, useRef, useState } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { StreamLanguage } from "@codemirror/language";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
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

function languageFor(name: string) {
  if (/\.json$/i.test(name)) return json();
  if (/\.ya?ml$/i.test(name)) return yaml();
  if (/\.(sh|bash|zsh)$/i.test(name) || /^\.bash(rc|_profile)$/.test(name)) return StreamLanguage.define(shell);
  if (/^Dockerfile(?:\.|$)/i.test(name)) return StreamLanguage.define(dockerFile);
  if (/nginx.*\.conf$/i.test(name) || /(?:^|\/)nginx(?:\/|$)/.test(name)) return StreamLanguage.define(nginx);
  return [];
}

export function FileEditor({ file, dismiss, saved, dark }: {
  file: EditFile; dark: boolean; dismiss: () => void; saved: () => void;
}) {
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
      extensions: [basicSetup, editorTheme(dark), syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle), languageFor(`${file.directory}/${file.name}`), EditorView.contentAttributes.of({ "aria-label": "远端文本内容" }),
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
      <p className="muted mono editor-path" title={file.directory}>{file.directory}</p>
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
