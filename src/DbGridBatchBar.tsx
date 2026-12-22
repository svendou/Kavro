import { memo } from "react";
import { SelectField } from "./ui";

export const DbGridBatchBar = memo(function DbGridBatchBar({
  selectedCount,
  table,
  columns,
  batchCol,
  setBatchCol,
  batchVal,
  setBatchVal,
  saving,
  onCopy,
  onFill,
  onDelete,
  onClearSelection,
}: {
  selectedCount: number;
  table?: string;
  columns: string[];
  batchCol: string;
  setBatchCol: (col: string) => void;
  batchVal: string;
  setBatchVal: (v: string) => void;
  saving: boolean;
  onCopy: (fmt: "csv" | "json" | "sql") => void;
  onFill: (val: string | null) => void;
  onDelete: () => void;
  onClearSelection: () => void;
}) {
  return (
    <div className="db-batch-bar">
      <span>已多选 {selectedCount} 行</span>
      <button type="button" className="pill" onClick={() => onCopy("csv")}>
        复制 CSV
      </button>
      <button type="button" className="pill" onClick={() => onCopy("json")}>
        复制 JSON
      </button>
      {table && (
        <>
          <button type="button" className="pill" onClick={() => onCopy("sql")}>
            复制 INSERT
          </button>
          <div className="db-batch-col-picker">
            <SelectField
              label="批量赋值列"
              value={batchCol || columns[0] || ""}
              change={setBatchCol}
              options={columns.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <input
            className="db-batch-input"
            placeholder="批量赋值内容"
            value={batchVal}
            onChange={(e) => setBatchVal(e.target.value)}
          />
          <button type="button" className="pill primary" disabled={saving} onClick={() => onFill(batchVal)}>
            批量填充
          </button>
          <button type="button" className="pill" disabled={saving} onClick={() => onFill(null)}>
            批量 NULL
          </button>
          <button type="button" className="pill danger" disabled={saving} onClick={onDelete}>
            批量删除
          </button>
        </>
      )}
      <button type="button" className="pill" onClick={onClearSelection}>
        取消多选
      </button>
    </div>
  );
});
