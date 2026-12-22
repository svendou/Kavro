import { Modal } from "./ui";
import { targetLabel, type Target } from "./dbClient";
import { atomic, sqlAction } from "./sqlBatch";

export function DbWriteConfirmModal({
  p,
  pending,
  prodConfirmText,
  setProdConfirmText,
  onCancel,
  onConfirm,
}: {
  p: Target;
  pending: string[];
  prodConfirmText: string;
  setProdConfirmText: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isDanger = pending.some((s) => sqlAction(s).danger);
  const needProdGuard = p.colorTag === "prod" && isDanger;
  const guardToken = p.database || "CONFIRM";

  return (
    <Modal title={needProdGuard ? "生产环境高危写入确认" : "确认执行写入"} dismiss={onCancel}>
      <div className="dialog-content">
        <strong>{targetLabel(p)}</strong>
        {pending.length > 1 && (
          <p>
            {atomic(pending)
              ? "在同一事务中执行，回滚需要表引擎支持。"
              : "本批包含非事务语句，将逐条提交，出错前的更改可能保留。"}
          </p>
        )}
        {isDanger && (
          <div className="warning-box" role="alert">
            包含删除对象或没有 WHERE 条件的整表操作。
          </div>
        )}
        <pre className="command-output">{pending.join(";\n")}</pre>
        {needProdGuard && (
          <label className="field">
            <span>
              生产库保护：请输入 <code>{guardToken}</code> 以解锁执行
            </span>
            <input
              autoFocus
              value={prodConfirmText}
              onChange={(e) => setProdConfirmText(e.target.value)}
              placeholder={guardToken}
            />
          </label>
        )}
      </div>
      <footer className="dialog-actions">
        <button className="pill" data-modal-focus onClick={onCancel}>
          取消
        </button>
        <button
          className="pill danger"
          disabled={needProdGuard && prodConfirmText.trim() !== guardToken}
          onClick={onConfirm}
        >
          确认执行
        </button>
      </footer>
    </Modal>
  );
}
