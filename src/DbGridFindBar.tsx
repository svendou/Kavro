import { memo } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { IconButton } from "./ui";

export const DbGridFindBar = memo(function DbGridFindBar({
  findText,
  setFindText,
  findIdx,
  setFindIdx,
  matchCount,
  onJump,
  onClose,
  showReplace,
  replaceText,
  setReplaceText,
  saving,
  onReplaceAll,
}: {
  findText: string;
  setFindText: (v: string) => void;
  findIdx: number;
  setFindIdx: (idx: number) => void;
  matchCount: number;
  onJump: (nextIdx: number) => void;
  onClose: () => void;
  showReplace: boolean;
  replaceText: string;
  setReplaceText: (v: string) => void;
  saving: boolean;
  onReplaceAll: () => void;
}) {
  return (
    <div className="db-find-bar" role="search" aria-label="表内查找">
      <Search size={14} />
      <input
        autoFocus
        type="search"
        aria-label="查找当前页单元格"
        placeholder="在当前页查找内容，回车跳转下一个…"
        value={findText}
        onChange={(e) => {
          setFindText(e.target.value);
          setFindIdx(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && matchCount) {
            e.preventDefault();
            const next = e.shiftKey
              ? (findIdx - 1 + matchCount) % matchCount
              : (findIdx + 1) % matchCount;
            onJump(next);
          }
        }}
      />
      <span className="db-find-count">
        {matchCount ? `${findIdx + 1} / ${matchCount}` : findText.trim() ? "0 匹配" : ""}
      </span>
      <IconButton
        label="上一个匹配"
        disabled={!matchCount}
        onClick={() => onJump((findIdx - 1 + matchCount) % matchCount)}
      >
        <ChevronUp size={14} />
      </IconButton>
      <IconButton
        label="下一个匹配"
        disabled={!matchCount}
        onClick={() => onJump((findIdx + 1) % matchCount)}
      >
        <ChevronDown size={14} />
      </IconButton>
      {showReplace && (
        <>
          <input
            type="text"
            aria-label="替换为"
            placeholder="替换为…"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
          />
          <button
            type="button"
            className="pill"
            disabled={!matchCount || saving}
            onClick={onReplaceAll}
          >
            全部替换
          </button>
        </>
      )}
      <IconButton label="关闭查找" onClick={onClose}>
        <X size={14} />
      </IconButton>
    </div>
  );
});
