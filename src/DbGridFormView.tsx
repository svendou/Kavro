import { lazy, Suspense, useState } from "react";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton } from "./ui";
import { DbErrorBanner } from "./DbModalFeedback";

const JsonEditor = lazy(() => import("./JsonEditor").then((m) => ({ default: m.JsonEditor })));

export function DbGridFormView({
  activeFormRow,
  activeFormPos,
  ids,
  columns,
  visibleIndices,
  isInsertRow,
  canEditRow,
  getCellValue,
  isCellEditable,
  onSelectRow,
  onApplyParsed,
  onError,
}: {
  activeFormRow: number;
  activeFormPos: number;
  ids: number[];
  columns: string[];
  visibleIndices: number[];
  isInsertRow: boolean;
  canEditRow: boolean;
  getCellValue: (i: number, j: number) => string | null;
  isCellEditable: (i: number, j: number) => boolean;
  onSelectRow: (rowId: number) => void;
  onApplyParsed: (parsed: Record<string, unknown>) => void;
  onError: (msg: string) => void;
}) {
  const [jsonExpandNested, setJsonExpandNested] = useState(false);
  const [jsonCompact, setJsonCompact] = useState(false);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [jsonErr, setJsonErr] = useState("");
  const [jsonCopied, setJsonCopied] = useState(false);

  const rowObj: Record<string, unknown> = {};
  for (const j of visibleIndices) {
    const colName = columns[j];
    const raw = getCellValue(activeFormRow, j);
    if (raw === null) {
      rowObj[colName] = null;
    } else if (jsonExpandNested) {
      const trimmed = raw.trim();
      if (
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]"))
      ) {
        try {
          rowObj[colName] = JSON.parse(trimmed);
          continue;
        } catch {
          // keep as string
        }
      }
      rowObj[colName] = raw;
    } else {
      rowObj[colName] = raw;
    }
  }
  const formatted = JSON.stringify(rowObj, null, jsonCompact ? 0 : 2);
  const displayJson = jsonDraft ?? formatted;

  const applyJsonToRow = () => {
    setJsonErr("");
    try {
      const parsed = JSON.parse(displayJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setJsonErr("根节点必须是 JSON 对象（{ ... }）");
        return;
      }
      onApplyParsed(parsed as Record<string, unknown>);
      setJsonDraft(null);
    } catch (e) {
      setJsonErr("JSON 格式错误：" + String(e));
    }
  };

  void isCellEditable;

  return (
    <div className="db-form-view db-json-row-view">
      <div className="db-form-nav">
        <div className="db-json-row-nav-left">
          <span>
            第 {activeFormPos + 1} / {ids.length} 行
            {isInsertRow ? "（新增）" : ""}
          </span>
          <IconButton
            label="上一行"
            disabled={activeFormPos <= 0}
            onClick={() => {
              setJsonDraft(null);
              setJsonErr("");
              onSelectRow(ids[activeFormPos - 1]);
            }}
          >
            <ChevronLeft size={14} />
          </IconButton>
          <IconButton
            label="下一行"
            disabled={activeFormPos >= ids.length - 1}
            onClick={() => {
              setJsonDraft(null);
              setJsonErr("");
              onSelectRow(ids[activeFormPos + 1]);
            }}
          >
            <ChevronRight size={14} />
          </IconButton>
        </div>
        <div className="db-json-row-actions">
          <button
            type="button"
            className={"pill" + (jsonExpandNested ? " primary" : "")}
            title="自动解析字符串形式的嵌套 JSON 字段"
            onClick={() => {
              setJsonDraft(null);
              setJsonExpandNested((v) => !v);
            }}
          >
            {jsonExpandNested ? "已展开嵌套 JSON" : "展开嵌套 JSON"}
          </button>
          <button
            type="button"
            className="pill"
            onClick={() => {
              setJsonDraft(null);
              setJsonCompact((v) => !v);
            }}
          >
            {jsonCompact ? "格式化" : "压缩"}
          </button>
          <button
            type="button"
            className="pill"
            onClick={() => {
              void writeText(displayJson)
                .then(() => {
                  setJsonCopied(true);
                  setTimeout(() => setJsonCopied(false), 1200);
                })
                .catch((e) => onError(String(e)));
            }}
          >
            <Copy size={13} /> {jsonCopied ? "已复制" : "复制 JSON"}
          </button>
          {canEditRow && jsonDraft !== null && (
            <>
              <button
                type="button"
                className="pill"
                onClick={() => {
                  setJsonDraft(null);
                  setJsonErr("");
                }}
              >
                重置
              </button>
              <button type="button" className="pill primary" onClick={applyJsonToRow}>
                应用到当前行
              </button>
            </>
          )}
        </div>
      </div>
      <DbErrorBanner message={jsonErr} />
      <div className="db-json-row-editor">
        <Suspense fallback={<pre className="db-json-fallback">{displayJson}</pre>}>
          <JsonEditor
            value={displayJson}
            readOnly={!canEditRow}
            onChange={(next) => {
              setJsonErr("");
              setJsonDraft(next);
            }}
          />
        </Suspense>
      </div>
    </div>
  );
}
