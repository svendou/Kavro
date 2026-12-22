import type { Dispatch, SetStateAction } from "react";
import { Modal } from "./ui";

export function DbGridColsModal({
  columns,
  hiddenCols,
  setHiddenCols,
  onClose,
}: {
  columns: string[];
  hiddenCols: Set<number>;
  setHiddenCols: Dispatch<SetStateAction<Set<number>>>;
  onClose: () => void;
}) {
  return (
    <Modal title="列显示设置" dismiss={onClose}>
      <div className="dialog-content db-cols-list">
        {columns.map((col, idx) => {
          const shown = !hiddenCols.has(idx);
          return (
            <label key={idx} className="checkbox">
              <input
                type="checkbox"
                checked={shown}
                onChange={(e) => {
                  setHiddenCols((old) => {
                    const next = new Set(old);
                    if (e.target.checked) next.delete(idx);
                    else if (columns.length - next.size > 1) next.add(idx);
                    return next;
                  });
                }}
              />
              <span>{col}</span>
            </label>
          );
        })}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={() => setHiddenCols(new Set())}>
          全部显示
        </button>
        <button type="button" className="pill primary" onClick={onClose}>
          完成
        </button>
      </footer>
    </Modal>
  );
}
