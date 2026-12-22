import { lazy, Suspense, type Dispatch, type SetStateAction } from "react";
import { Clock } from "lucide-react";
import { Modal } from "./ui";
import { isBoolType, isDateTimeType, parseEnumOptions } from "./dbGridUtils";

const JsonEditor = lazy(() => import("./JsonEditor").then((m) => ({ default: m.JsonEditor })));

export type CellDialogState = {
  name: string;
  text: string;
  apply: (v: string | null) => void;
};

export function DbGridDialogs({
  dialog,
  setDialog,
  columnTypes,
  nowTimestamp,
  dialogJsonMode,
  setDialogJsonMode,
  formatError,
  showError,
  detail,
  inspect,
  preview,
  previewTitle,
  saving,
  setPreview,
  onSubmitPreview,
}: {
  dialog: CellDialogState | undefined;
  setDialog: (d: CellDialogState | undefined) => void;
  columnTypes?: Record<string, string>;
  nowTimestamp: () => string;
  dialogJsonMode: boolean;
  setDialogJsonMode: Dispatch<SetStateAction<boolean>>;
  formatError: string;
  showError: (msg: string) => void;
  detail: string | undefined;
  inspect: (v: string | undefined) => void;
  preview: string | undefined;
  previewTitle: string;
  saving: boolean;
  setPreview: (v: string | undefined) => void;
  onSubmitPreview: () => void;
}) {
  return (
    <>
      {dialog && (() => {
        const colType = columnTypes?.[dialog.name];
        const enumOpts = parseEnumOptions(colType);
        const isDt = isDateTimeType(colType);
        const isBool = isBoolType(colType);
        return (
          <Modal title={"编辑单元格 · " + dialog.name + (colType ? ` (${colType})` : "")} dismiss={() => setDialog(undefined)}>
            <div className="dialog-content db-cell-dialog-body">
              {(enumOpts.length > 0 || isDt || isBool) && (
                <div className="db-smart-cell-bar">
                  {enumOpts.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={"pill" + (dialog.text === opt ? " primary" : "")}
                      onClick={() => setDialog({ ...dialog, text: opt })}
                    >
                      {opt}
                    </button>
                  ))}
                  {isBool && (
                    <>
                      <button
                        type="button"
                        className={"pill" + (dialog.text === "1" ? " primary" : "")}
                        onClick={() => setDialog({ ...dialog, text: "1" })}
                      >
                        1 (True)
                      </button>
                      <button
                        type="button"
                        className={"pill" + (dialog.text === "0" ? " primary" : "")}
                        onClick={() => setDialog({ ...dialog, text: "0" })}
                      >
                        0 (False)
                      </button>
                    </>
                  )}
                  {isDt && (
                    <>
                      <button
                        type="button"
                        className="pill"
                        onClick={() => setDialog({ ...dialog, text: nowTimestamp() })}
                      >
                        <Clock size={12} /> 此刻
                      </button>
                      <button
                        type="button"
                        className="pill"
                        onClick={() => setDialog({ ...dialog, text: nowTimestamp().slice(0, 10) })}
                      >
                        今天
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      dialog.apply(null);
                      setDialog(undefined);
                    }}
                  >
                    置为 NULL
                  </button>
                </div>
              )}
              {dialogJsonMode ? (
                <div className="db-cell-json-editor">
                  <Suspense fallback={<textarea className="db-value" aria-label="单元格值" value={dialog.text} onChange={(e) => setDialog({ ...dialog, text: e.target.value })} />}>
                    <JsonEditor
                      value={dialog.text}
                      onChange={(next) => {
                        showError("");
                        setDialog({ ...dialog, text: next });
                      }}
                    />
                  </Suspense>
                </div>
              ) : (
                <textarea
                  className="db-value"
                  aria-label="单元格值"
                  autoFocus
                  spellCheck={false}
                  value={dialog.text}
                  onChange={(e) => {
                    showError("");
                    setDialog({ ...dialog, text: e.target.value });
                  }}
                />
              )}
              {formatError && <div role="alert">{formatError}</div>}
            </div>
            <footer className="dialog-actions">
              <button
                type="button"
                className="pill"
                onClick={() => setDialogJsonMode((v) => !v)}
              >
                {dialogJsonMode ? "纯文本模式" : "JSON 高亮"}
              </button>
              <button
                className="pill"
                onClick={() => {
                  try {
                    const parsed = JSON.parse(dialog.text, (_, v) => {
                      if (typeof v === "number" && !Number.isSafeInteger(v)) throw Error();
                      return v;
                    });
                    setDialog({ ...dialog, text: JSON.stringify(parsed, null, 2) });
                    setDialogJsonMode(true);
                  } catch {
                    showError("无法无损格式化此 JSON");
                  }
                }}
              >
                格式化 JSON
              </button>
              <button className="pill" onClick={() => setDialog(undefined)}>
                取消
              </button>
              <button
                className="pill primary"
                onClick={() => {
                  dialog.apply(dialog.text);
                  setDialog(undefined);
                }}
              >
                应用
              </button>
            </footer>
          </Modal>
        );
      })()}
      {detail !== undefined && (
        <Modal title="单元格内容" dismiss={() => inspect(undefined)}>
          <pre className="command-output">{detail}</pre>
        </Modal>
      )}
      {preview && (
        <Modal
          title={previewTitle}
          dismiss={() => {
            if (!saving) setPreview(undefined);
          }}
        >
          <pre className="command-output">{preview}</pre>
          <footer className="dialog-actions">
            <button className="pill" disabled={saving} onClick={() => setPreview(undefined)}>
              取消
            </button>
            <button className="pill primary" disabled={saving} onClick={onSubmitPreview}>
              提交
            </button>
          </footer>
        </Modal>
      )}

    </>
  );
}
