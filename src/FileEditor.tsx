import { useEffect, useRef, useState } from "react";
import { basicSetup, EditorView } from "codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { message, request } from "./data";
import { Modal } from "./ui";

export type EditFile = { session: string; directory: string; name: string; previous: string };

export function FileEditor({ file, dismiss, saved }: {
  file: EditFile; dismiss: () => void; saved: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!root.current) return;
    const view = new EditorView({
      parent: root.current,
      doc: file.previous,
      extensions: [basicSetup, oneDark, EditorView.contentAttributes.of({ "aria-label": "远端文本内容" }),
        EditorView.updateListener.of((update) => { if (update.docChanged) setChanged(true); })],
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
    if (!editor.current) return;
    const normalized = editor.current.state.doc.toString();
    const text = file.previous.includes("\r\n") && !file.previous.replaceAll("\r\n", "").includes("\n")
      ? normalized.replaceAll("\n", "\r\n") : normalized;
    setBusy(true);
    setError("");
    try {
      await request("save_remote_text", { id: file.session, directory: file.directory, name: file.name, previous: file.previous, text });
      saved();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={"远端编辑 · " + file.name} dismiss={close}>
    <div className="editor-shell">
      <p className="muted mono editor-path" title={file.directory}>{file.directory}</p>
      <div ref={root} className="file-editor" />
      {error && <p className="inline-error" role="alert">{error}</p>}
      {confirm && <p className="warning-box" role="status">还有未保存的修改。</p>}
    </div>
    <footer className="dialog-actions">
      {confirm && <button className="pill" onClick={() => setConfirm(false)}>继续编辑</button>}
      <button className={confirm ? "pill danger" : "pill"} disabled={busy} onClick={close}>{confirm ? "放弃修改" : "关闭"}</button>
      <button className="pill primary" disabled={busy || !changed} onClick={() => void save()}>{busy ? "正在保存…" : "保存到远端"}</button>
    </footer>
  </Modal>;
}
