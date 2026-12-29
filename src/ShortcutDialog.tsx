import { useEffect, useRef, useState } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { commandParameters, renderCommand } from "./commandParameters";
import { message } from "./data";
import { isSqlScriptType, normalizeScript, scriptFilename, scriptInterpreter, scriptTypes, stagedScriptFilename } from "./scriptType";
import { shortcutLanguage, usesParameters } from "./shortcuts";
import type { ScriptType } from "./scriptType";
import type { Command } from "./shortcuts";
import { Modal } from "./ui";

export type PrepareScript = (name: string, source: string, interpreter: "sh" | "bash" | "python3") => Promise<string>;

export function ShortcutDialog({ command, connected, scriptConnected, insert, editInTerminal, prepareScript, dismiss }: {
  command: Command; connected: boolean; scriptConnected: boolean;
  insert: (text: string, execute?: boolean) => void; prepareScript: PrepareScript;
  dismiss: (submitted?: boolean) => void;
  editInTerminal: (text: string, type: ScriptType) => void;
}) {
  const [running, setRunning] = useState(false);
  const pending = useRef<AbortController>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const type = command.scriptType;
  const interpreter = scriptInterpreter(type);
  const language = shortcutLanguage(command);
  const sql = isSqlScriptType(language);
  const canRun = !sql && (!type || Boolean(interpreter));
  const canSubmit = canRun && (type ? scriptConnected : connected);
  const parameterNames = !sql && usesParameters(type) ? commandParameters(command.text) : [];

  async function submit(form: HTMLFormElement, execute: boolean) {
    if (!canSubmit || pending.current) return;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const submission = new AbortController();
    pending.current = submission;
    try {
      let text = usesParameters(type) ? renderCommand(command.text, values) : command.text;
      if (interpreter) {
        setRunning(true);
        setError("");
        text = await prepareScript(stagedScriptFilename(command.name, interpreter), normalizeScript(text), interpreter);
      }
      if (submission.signal.aborted) return;
      dismiss(true);
      insert(text, execute);
    } catch (failure) {
      if (!submission.signal.aborted) setError(message(failure));
    } finally {
      pending.current = undefined;
      if (!submission.signal.aborted) setRunning(false);
    }
  }

  return <Modal size={type ? "medium" : undefined} title={type ? scriptFilename(command.name, type) : command.name} dismiss={() => {
    pending.current?.abort();
    dismiss();
  }}>
    <form autoComplete="off" onKeyDown={(event) => {
      if (type && event.key === "Enter" && event.repeat) event.preventDefault();
    }} onSubmit={(event) => {
      event.preventDefault();
      const button = (event.nativeEvent as SubmitEvent).submitter;
      void submit(event.currentTarget, button instanceof HTMLButtonElement && button.value === "execute");
    }}>
      <div className="dialog-content quick-form">
        {type && <p className="muted">{scriptTypes.find(({ value }) => value === type)?.label}</p>}
        <pre className={"command-preview mono" + (type ? " script-preview" : "")}>{command.text}</pre>
        {running && <p role="status" className="muted">正在准备脚本…</p>}
        {canRun && !canSubmit && <p className="muted">
          {type ? "请在 SSH 主机终端中运行脚本。" : "连接 SSH 主机后可填入终端。"}
        </p>}
        {parameterNames.map((name, index) => <label key={name}>{name}
          <input name={name} required data-modal-focus={index === 0 || undefined} maxLength={1024} />
        </label>)}
        {copied && <p role="status" className="muted">已复制内容</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
      </div>
      <footer className="dialog-actions">{canRun ? <>
        {type ? <button type="button" className="pill" disabled={!canSubmit || running} onClick={(event) => {
          const form = event.currentTarget.form;
          if (form?.reportValidity()) void submit(form, false);
        }}>填入执行命令</button> : <>
          <button type="button" className="pill" onClick={() => dismiss()}>取消</button>
          <button type="submit" className="pill" disabled={!canSubmit}>仅填入</button>
        </>}
        <button type="submit" className="pill primary" value="execute" disabled={!canSubmit || running}
          data-modal-focus={Boolean(type && !parameterNames.length && canSubmit) || undefined}>
          {type ? "运行脚本" : "填入并执行"}
        </button>
      </> : <>
        {sql && connected && <button type="button" className="pill primary" onClick={() => {
          dismiss(true);
          editInTerminal(command.text, language);
        }}>在终端编辑器打开</button>}
        <button type="button" className="pill" onClick={() => {
        void writeText(command.text).then(() => { setError(""); setCopied(true); })
          .catch((failure) => setError(message(failure)));
      }}>复制内容</button></>}</footer>
    </form>
  </Modal>;
}
