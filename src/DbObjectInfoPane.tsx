import { memo } from "react";
import { X } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton } from "./ui";
import { tokenizeDdl } from "./ddlHighlight";

function renderDdlHighlighted(ddl: string) {
  return tokenizeDdl(ddl).map((tok, i) =>
    tok.kind === "plain" ? (
      tok.value
    ) : (
      <span key={i} className={`db-ddl-${tok.kind}`}>
        {tok.value}
      </span>
    ),
  );
}

export const DbObjectInfoPane = memo(function DbObjectInfoPane({
  name,
  width,
  setWidth,
  tab,
  setTab,
  infoLoading,
  tableInfo,
  ddlLoading,
  ddl,
  ddlCopied,
  setDdlCopied,
  onClose,
  onError,
}: {
  name: string;
  width: number;
  setWidth: (w: number) => void;
  tab: "info" | "ddl";
  setTab: (t: "info" | "ddl") => void;
  infoLoading: boolean;
  tableInfo: [string, string][];
  ddlLoading: boolean;
  ddl: string;
  ddlCopied: boolean;
  setDdlCopied: (v: boolean) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}) {
  return (
    <aside className="db-obj-info-pane" style={{ width }} aria-label="表对象信息">
      <div
        className="db-obj-info-resize"
        title="拖动调整侧栏宽度"
        onPointerDown={(e) => {
          const grip = e.currentTarget;
          const startX = e.clientX;
          const startW = width;
          grip.setPointerCapture(e.pointerId);
          const cleanup = (ev: PointerEvent) => {
            grip.onpointermove = null;
            grip.onpointerup = null;
            grip.onpointercancel = null;
            if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId);
          };
          grip.onpointermove = (ev) => {
            const next = Math.max(200, Math.min(640, startW + (startX - ev.clientX)));
            setWidth(next);
          };
          grip.onpointerup = cleanup;
          grip.onpointercancel = cleanup;
        }}
      />
      <div className="db-obj-info-head">
        <strong title={name}>{name}</strong>
        <IconButton label="关闭对象信息" onClick={onClose}>
          <X size={13} />
        </IconButton>
      </div>
      <div className="db-obj-info-tabs" role="tablist" aria-label="对象详情视图">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "info"}
          className={"db-obj-info-tab" + (tab === "info" ? " active" : "")}
          onClick={() => setTab("info")}
        >
          信息
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ddl"}
          className={"db-obj-info-tab" + (tab === "ddl" ? " active" : "")}
          onClick={() => setTab("ddl")}
        >
          DDL
        </button>
      </div>
      <div className="db-obj-info-body">
        {tab === "info" ? (
          infoLoading ? (
            <p className="db-inspector-empty">正在读取表信息…</p>
          ) : (
            tableInfo.map(([k, v]) => (
              <div key={k} className="db-obj-info-row">
                <span>{k}</span>
                <strong title={v}>{v}</strong>
              </div>
            ))
          )
        ) : ddlLoading ? (
          <p className="db-inspector-empty">正在读取建表语句…</p>
        ) : (
          <div className="db-obj-info-ddl-wrap">
            <div className="db-obj-info-ddl-actions">
              <button
                type="button"
                className="pill"
                disabled={!ddl}
                onClick={() => {
                  void writeText(ddl)
                    .then(() => {
                      setDdlCopied(true);
                      setTimeout(() => setDdlCopied(false), 1200);
                    })
                    .catch((e) => onError(String(e)));
                }}
              >
                {ddlCopied ? "已复制 DDL" : "复制 DDL"}
              </button>
            </div>
            <pre className="db-obj-info-ddl">{renderDdlHighlighted(ddl || "-- 暂无建表语句")}</pre>
          </div>
        )}
      </div>
    </aside>
  );
});
