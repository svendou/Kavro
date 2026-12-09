import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useRef, useState } from "react";
import { message } from "./data";
import { ScriptEditor } from "./ScriptEditor";
import type { ScriptEditorHandle } from "./ScriptEditor";
import { detectScriptType, normalizeScript, scriptTypeOptions } from "./scriptType";
import type { ScriptType } from "./scriptType";
import { checkSyntax } from "./syntaxCheck";
import { Modal, SelectField } from "./ui";

export function TerminalEditor({ initialText, initialType, dark, canStageMysql, fill, dismiss }: {
  initialText: string; initialType?: ScriptType; dark: boolean; canStageMysql: boolean;
  fill: (text: string, mysql: boolean, signal: AbortSignal) => Promise<void>; dismiss: () => void;
}) {
  const [text, setText] = useState(() => normalizeScript(initialText));
  const [language, setLanguage] = useState<ScriptType | "auto">(initialType ?? "auto");
  const [mode, setMode] = useState<"terminal" | "mysql">("terminal");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<Awaited<ReturnType<typeof checkSyntax>>>();
  const [skipCheck, setSkipCheck] = useState(false);
  const editor = useRef<ScriptEditorHandle | null>(null);
  const currentCheck = useRef(0);
  const pending = useRef<AbortController>(undefined);
  const detected = detectScriptType("", text);
  const type = language === "auto" ? detected : language;
  const mysqlAvailable = canStageMysql && (type === "mysql" || type === "sql");
  const mysql = mysqlAvailable && mode === "mysql";
  useEffect(() => () => { pending.current?.abort(); currentCheck.current++; }, []);

  function clearFeedback() {
    currentCheck.current++;
    setChecking(false);
    setFeedback(undefined);
    setSkipCheck(false);
  }

  async function inspectSyntax() {
    const check = ++currentCheck.current;
    setSkipCheck(false);
    setChecking(true);
    setFeedback(undefined);
    try {
      const result = await checkSyntax(type, text, () => editor.current ? editor.current.firstSyntaxError(type) : null);
      if (check === currentCheck.current) setFeedback(result);
    } catch (error) {
      if (check === currentCheck.current) setFeedback({ text: message(error), error: true });
    } finally {
      if (check === currentCheck.current) setChecking(false);
    }
  }

  async function submit() {
    if (pending.current || !text.trim()) return;
    if (new TextEncoder().encode(text).length > 1024 * 1024) {
      setFeedback({ text: "编辑器每次最多填入 1 MiB 文本。", error: true });
      return;
    }
    const allowUnchecked = skipCheck && feedback?.canContinue === true;
    const attempt = new AbortController();
    pending.current = attempt;
    setBusy(true);
    clearFeedback();
    try {
      if (!allowUnchecked) {
        const result = await checkSyntax(type, text, () => editor.current ? editor.current.firstSyntaxError(type) : null);
        if (attempt.signal.aborted) return;
        if (result.error) { setFeedback(result); return; }
      }
      await fill(text, mysql, attempt.signal);
      if (!attempt.signal.aborted) dismiss();
    } catch (error) {
      if (!attempt.signal.aborted) setFeedback({ text: message(error), error: true });
    } finally {
      pending.current = undefined;
      if (!attempt.signal.aborted) setBusy(false);
    }
  }

  return <Modal title="终端编辑器" size="editor" dismiss={() => { pending.current?.abort(); dismiss(); }}>
    <div className="dialog-content terminal-editor">
      <div className="terminal-editor-tools">
        <SelectField label="编辑器语法" fitOptions value={language} options={[...scriptTypeOptions]}
          selectedLabel={language === "auto" && text.trim() ? scriptTypeOptions.find(({ value }) => value === detected)?.label : undefined}
          change={(value) => { setLanguage(value); setMode("terminal"); clearFeedback(); }} disabled={busy} />
        <button type="button" className="pill" disabled={busy || checking || !text.trim()}
          onClick={() => void inspectSyntax()}>{checking ? "检查中…" : "检查语法"}</button>
        <span className="muted mono" title="编辑器使用 Linux 换行">LF</span>
      </div>
      <ScriptEditor readOnly={busy} text={text} type={type} dark={dark} focus label="终端编辑器内容" handle={editor}
        change={(value) => { setText(value); clearFeedback(); }} />
      {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "inline-error" : "muted"}>{feedback.text}</p>}
      {feedback?.canContinue && <label className="checkbox"><input type="checkbox" checked={skipCheck}
        onChange={(event) => setSkipCheck(event.target.checked)} />跳过本地检查</label>}
    </div>
    <footer className="dialog-actions">
      {mysqlAvailable && <SelectField label="填入方式" value={mode} disabled={busy}
        options={[
          { value: "terminal", label: "直接填入" },
          { value: "mysql", label: "SQL 脚本", title: "用于已登录的 MySQL 终端" },
        ]}
        change={(value) => { setMode(value); clearFeedback(); }} />}
      <button type="button" className="pill" disabled={busy || !text.trim()} onClick={() => {
        void writeText(text).then(() => setFeedback({ text: "已复制内容", error: false }),
          (error) => setFeedback({ text: message(error), error: true }));
      }}>复制</button>
      <button type="button" className="pill primary" disabled={busy || !text.trim()} onClick={() => void submit()}>{busy ? "准备中…" : "填入"}</button>
    </footer>
  </Modal>;
}
