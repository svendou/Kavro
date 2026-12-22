import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  Copy,
  FileCode2,
  LayoutList,
  Minus,
  PanelRight,
  Plus,
  Redo2,
  Save,
  Search,
  Undo2,
  X,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { inserts } from "./dbDump";
import { resultCsv } from "./resultCsv";
import {
  computeNumericStats,
  formatUnixTimestamp,
  tryDecodeBase64Text,
  tryDecodeUrlText,
} from "./dbExtraUtils";
import { ActionMenu, type MenuItem, IconButton, Modal, SelectField } from "./ui";
import { DbGridColsModal } from "./DbGridColsModal";
import { DbErrorBanner } from "./DbModalFeedback";
import { computeVirtualWindow } from "./dbVirtualWindow";
import { request } from "./data";
import { ident, quoteIdent, targetLabel, wire, type Page, type Target } from "./dbClient";

const ChartView = lazy(() => import("./DbChart").then((m) => ({ default: m.DbChart })));
const JsonEditor = lazy(() => import("./JsonEditor").then((m) => ({ default: m.JsonEditor })));

type Values = Record<string, string | null>;
type Edit = { kind: "insert" | "update" | "delete"; values: Values; keys: Values };

function sqlLiteral(v: string | null) {
  return v == null ? "NULL" : "'" + v.replaceAll("'", "''") + "'";
}

function nowTimestamp() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function toHex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, 2048); i += 16) {
    const slice = bytes.slice(i, i + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47, " ")}  ${ascii}`);
  }
  return lines.join("\n");
}

function isImagePreviewable(text: string): boolean {
  const s = text.trim();
  return /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(s) || /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg)(\?\S*)?$/i.test(s);
}

function parseEnumOptions(colType?: string): string[] {
  if (!colType) return [];
  const m = colType.trim().match(/^enum\s*\((.+)\)$/i);
  if (!m) return [];
  const opts: string[] = [];
  const re = /'((?:[^'\\]|''|\\.)*)'/g;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(m[1])) !== null) {
    opts.push(hit[1].replace(/''/g, "'").replace(/\\(['\\])/g, "$1"));
  }
  return opts;
}

function isDateTimeType(colType?: string): boolean {
  return Boolean(colType && /^(date|datetime|timestamp|time)/i.test(colType.trim()));
}

function isBoolType(colType?: string): boolean {
  return Boolean(colType && /^(tinyint\(1\)|bool|boolean|bit\(1\))(\s+unsigned)?$/i.test(colType.trim()));
}

function isJsonLike(colType?: string, text?: string): boolean {
  if (colType && /json/i.test(colType)) return true;
  const s = (text ?? "").trim();
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function sortBadge(rank: number): string {
  const circled = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨"];
  return circled[rank - 1] ?? `(${rank})`;
}

export function DbGrid({
  tools,
  toolsRight,
  belowTools,
  footer,
  sqlPreview,
  sort,
  onQuickFilter,
  foreignKeys,
  onJumpFk,
  columnTypes,
  page,
  offset,
  p,
  table,
  keys,
  changed,
  reload,
  fail,
}: {
  tools?: React.ReactNode;
  toolsRight?: React.ReactNode;
  belowTools?: React.ReactNode;
  footer?: React.ReactNode;
  sqlPreview?: string;
  sort?: {
    direction: (name: string) => "ascending" | "descending" | "none";
    order?: (name: string) => number;
    count?: number;
    clear?: () => void;
    disabled: boolean;
    toggle: (name: string, multi?: boolean) => void;
  };
  onQuickFilter?: (column: string, operator: "equals" | "not_equals" | "is_null", value: string) => void;
  foreignKeys?: Record<string, { refTable: string; refCol: string }>;
  onJumpFk?: (refTable: string, refCol: string, value: string) => void;
  columnTypes?: Record<string, string>;
  page: Page;
  offset?: number;
  p: Target;
  table?: string;
  keys: string[];
  changed: (v: boolean) => void;
  reload: () => void;
  fail: (s: string) => void;
}) {
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [undoStack, setUndoStack] = useState<Record<number, Edit>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<number, Edit>[]>([]);
  const [extra, setExtra] = useState<number[]>([]);
  const sequence = useRef(page.rows.length);
  const snapshot = useRef<Record<number, Edit>>({});
  const [cell, setCell] = useState<[number, number]>();
  const [focusedCell, setFocusedCell] = useState<[number, number]>();
  const [detail, inspect] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] }>();
  const [dialog, setDialog] = useState<{ name: string; text: string; apply: (v: string | null) => void }>();
  const [dialogJsonMode, setDialogJsonMode] = useState(false);
  const [jsonExpandNested, setJsonExpandNested] = useState(true);
  const [jsonCompact, setJsonCompact] = useState(false);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [jsonErr, setJsonErr] = useState("");
  const [jsonCopied, setJsonCopied] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [formatError, showError] = useState("");
  const [selected, select] = useState<number>();
  const [selectedRows, setSelectedRows] = useState<Set<number>>(() => new Set());
  const [frozenCount, setFrozenCount] = useState(0);
  const [chartView, setChartView] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorDraft, setInspectorDraft] = useState("");
  const [inspectorHex, setInspectorHex] = useState(false);
  const [inspectorJsonMode, setInspectorJsonMode] = useState(false);
  const [inspectorError, setInspectorError] = useState("");
  const [density, setDensity] = useState<"compact" | "normal" | "comfortable">("normal");
  const [replaceText, setReplaceText] = useState("");
  const [batchCol, setBatchCol] = useState("");
  const [batchVal, setBatchVal] = useState("");
  const [formView, setFormView] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [findIdx, setFindIdx] = useState(0);
  const [hiddenCols, setHiddenCols] = useState<Set<number>>(() => new Set());
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number }>();
  const [colsModal, setColsModal] = useState(false);
  const { columns, rows } = page;
  const [widths, setWidths] = useState<number[]>();
  const columnSignature = columns.join("\0");

  const visibleIndices = useMemo(
    () => columns.map((_, idx) => idx).filter((idx) => !hiddenCols.has(idx)),
    [columns, hiddenCols],
  );
  useEffect(() => {
    setFrozenCount((n) => Math.min(n, visibleIndices.length));
  }, [visibleIndices.length]);

  const estimate = (name: string, sample: (string | null)[]) => {
    const values = [name, ...sample.filter((v): v is string => typeof v === "string")];
    const longest = Math.max(...values.map((value) => value.split(/[\r\n]/)[0].length), 0);
    if (/^(id|count|enabled|active|status|flag|sort|order|priority)$/i.test(name)) return 88;
    if (/(date|time|created|updated|at)$/i.test(name)) return Math.min(160, Math.max(120, longest * 8 + 30));
    return Math.max(72, Math.min(320, longest * 8 + 32));
  };
  useEffect(() => {
    setWidths(columns.map((name, j) => estimate(name, rows.slice(0, 30).map((row) => row[j]))));
    setHiddenCols(new Set());
  }, [columnSignature]);

  const width = (j: number) => widths?.[j] ?? 160;
  const ids = useMemo(() => Object.keys(rows).map(Number).concat(extra), [rows, extra]);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  useEffect(() => {
    setScrollTop(0);
    if (gridScrollRef.current) gridScrollRef.current.scrollTop = 0;
  }, [columnSignature, rows]);
  const virtualEnabled = ids.length > 200;
  const vWin = useMemo(
    () =>
      virtualEnabled
        ? computeVirtualWindow(ids.length, scrollTop, viewportHeight, 28, 12)
        : { start: 0, end: ids.length, offsetTop: 0, totalHeight: ids.length * 28 },
    [virtualEnabled, ids.length, scrollTop, viewportHeight],
  );
  const renderedIds = useMemo(
    () => (virtualEnabled ? ids.slice(vWin.start, vWin.end) : ids),
    [virtualEnabled, ids, vWin.start, vWin.end],
  );
  const bottomSpacer = virtualEnabled ? Math.max(0, vWin.totalHeight - vWin.end * 28) : 0;

  function autoFitColumn(j: number) {
    const colName = columns[j] ?? "";
    let maxLen = colName.length;
    for (const i of ids.slice(0, 200)) {
      const v = getCellValue(i, j);
      if (v != null) {
        const firstLine = v.split(/[\r\n]/)[0].length;
        if (firstLine > maxLen) maxLen = firstLine;
      }
    }
    const fitted = Math.max(80, Math.min(560, maxLen * 8 + 36));
    setWidths((old) => {
      const next = (old ?? columns.map((_, idx) => width(idx))).slice();
      next[j] = fitted;
      return next;
    });
  }

  function stickyOffset(visIdx: number): number | undefined {
    if (visIdx >= frozenCount) return undefined;
    let left = 48;
    for (let k = 0; k < visIdx; k++) left += width(visibleIndices[k]);
    return left;
  }

  function handleRowClick(i: number, e: React.MouseEvent) {
    if (e.ctrlKey || e.metaKey) {
      setSelectedRows((old) => {
        const next = new Set(old);
        if (next.has(i)) next.delete(i);
        else next.add(i);
        return next;
      });
    } else if (e.shiftKey && selected !== undefined) {
      const a = ids.indexOf(selected);
      const b = ids.indexOf(i);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelectedRows(new Set(ids.slice(lo, hi + 1)));
      }
    } else {
      setSelectedRows(new Set([i]));
    }
    select(i);
  }

  function batchDeleteSelected() {
    if (!selectedRows.size) return;
    const next = { ...edits };
    const dropExtra = new Set<number>();
    for (const i of selectedRows) {
      if (edits[i]?.kind === "insert") {
        dropExtra.add(i);
        delete next[i];
      } else if (editable) {
        next[i] = { ...original(i), kind: "delete" };
      }
    }
    if (dropExtra.size) setExtra((old) => old.filter((n) => !dropExtra.has(n)));
    setSelectedRows(new Set());
    select(undefined);
    update(next);
  }

  function copySelectedRows(fmt: "csv" | "json" | "sql") {
    const picked = ids
      .filter((i) => selectedRows.has(i))
      .map((i) => columns.map((_, j) => getCellValue(i, j)));
    if (!picked.length) return;
    const subPage = { ...page, rows: picked };
    const text =
      fmt === "csv"
        ? resultCsv(subPage)
        : fmt === "json"
          ? JSON.stringify(
              picked.map((r) => Object.fromEntries(columns.map((c, idx) => [c, r[idx]]))),
              null,
              2,
            )
          : table
            ? inserts(p, table, subPage)
            : "";
    if (text) void writeText(text).catch((e) => fail(String(e)));
  }

  function getCellValue(i: number, j: number): string | null {
    const edit = edits[i];
    const name = columns[j];
    if (edit && Object.hasOwn(edit.values, name)) return edit.values[name];
    return rows[i]?.[j] ?? null;
  }

  const matches = useMemo(() => {
    const q = findText.trim().toLowerCase();
    if (!findOpen || !q) return [] as [number, number][];
    const list: [number, number][] = [];
    for (const i of ids) {
      for (const j of visibleIndices) {
        const v = getCellValue(i, j);
        if (v != null && v.toLowerCase().includes(q)) list.push([i, j]);
      }
    }
    return list;
  }, [findOpen, findText, ids, visibleIndices, edits, rows]);

  const matchSet = useMemo(() => new Set(matches.map(([r, c]) => `${r}:${c}`)), [matches]);

  useEffect(() => {
    if (findIdx >= matches.length) setFindIdx(0);
  }, [matches.length]);

  function update(next: Record<number, Edit>, recordHistory = true) {
    if (recordHistory) {
      setUndoStack((old) => [...old.slice(-39), edits]);
      setRedoStack([]);
    }
    setEdits(next);
    changed(!!Object.keys(next).length);
  }
  function undoEdit() {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((old) => old.slice(0, -1));
    setRedoStack((old) => [...old, edits]);
    setEdits(prev);
    changed(!!Object.keys(prev).length);
  }
  function redoEdit() {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((old) => old.slice(0, -1));
    setUndoStack((old) => [...old, edits]);
    setEdits(next);
    changed(!!Object.keys(next).length);
  }
  function batchFillSelected(val: string | null) {
    const col = batchCol || columns[0];
    if (!col || !selectedRows.size || !table) return;
    const colIdx = columns.indexOf(col);
    if (colIdx < 0) return;
    const next = { ...edits };
    for (const i of selectedRows) {
      if (!isCellEditable(i, colIdx)) continue;
      const base = next[i] ?? original(i);
      const raw = rows[i]?.[colIdx];
      const values = { ...base.values, [col]: val };
      if (base.kind === "update" && val === raw) delete values[col];
      if (base.kind === "update" && !Object.keys(values).length) delete next[i];
      else next[i] = { ...base, values };
    }
    update(next);
  }
  function original(i: number): Edit {
    const pk = Object.fromEntries(keys.map((k) => [k, rows[i][columns.indexOf(k)]]));
    return { kind: "update", values: {}, keys: pk };
  }
  function insert(seedValues?: Values) {
    const i = sequence.current++;
    snapshot.current = edits;
    setExtra([...extra, i]);
    select(i);
    setCell([i, 0]);
    update({ ...edits, [i]: { kind: "insert", values: seedValues ? { ...seedValues } : {}, keys: {} } });
  }
  function remove(i: number) {
    const next = { ...edits };
    if (edits[i]?.kind === "insert") {
      setExtra(extra.filter((n) => n !== i));
      delete next[i];
    } else next[i] = { ...original(i), kind: "delete" };
    select(undefined);
    update(next);
  }
  function discard() {
    setExtra([]);
    setUndoStack([]);
    setRedoStack([]);
    update({}, false);
    setCell(undefined);
    select(undefined);
  }
  function save() {
    const batch = Object.values(edits);
    return submit(batch.length >= 10 || batch.some((entry) => entry.kind === "delete"));
  }
  async function submit(dry: boolean) {
    if (saving || !Object.keys(edits).length) return;
    setSaving(true);
    try {
      const sql = await request<string[]>("database_changes", {
        profile: wire(p),
        table,
        path: p.path,
        changes: Object.values(edits),
        preview: dry,
      });
      if (dry) setPreview(sql.join(";\n"));
      else {
        setPreview(undefined);
        discard();
        reload();
      }
    } catch (e) {
      setPreview(undefined);
      fail(String(e));
    } finally {
      setSaving(false);
    }
  }

  const editable =
    keys.length > 0 &&
    keys.every((k) => {
      const column = columns.indexOf(k);
      return (
        column >= 0 &&
        rows.every((row) => {
          const v = row[column];
          return v != null && !v.includes("\ufffd") && !v.startsWith("<BLOB ");
        })
      );
    });

  function setCellValue(i: number, j: number, v: string | null) {
    const name = columns[j];
    const edit = edits[i];
    const raw = rows[i]?.[j];
    const next = { ...edits };
    const base = edit ?? original(i);
    const values = { ...base.values, [name]: v };
    if (base.kind === "update" && v === raw) delete values[name];
    if (base.kind === "update" && !Object.keys(values).length) delete next[i];
    else next[i] = { ...base, values };
    update(next);
  }

  function isCellEditable(i: number, j: number) {
    const edit = edits[i];
    const raw = rows[i]?.[j];
    const incomplete = raw != null && (raw.includes("\ufffd") || /^<BLOB \d+ bytes>$/.test(raw));
    return Boolean(
      !incomplete && !saving && table && (editable || edit?.kind === "insert") && edit?.kind !== "delete",
    );
  }

  useEffect(() => {
    if (!inspectorOpen || !focusedCell) return;
    const [r, c] = focusedCell;
    const val = getCellValue(r, c);
    const text = val ?? "";
    setInspectorDraft(text);
    setInspectorError("");
    try {
      if (text.trim().startsWith("{") || text.trim().startsWith("[")) {
        JSON.parse(text);
        setInspectorJsonMode(true);
      } else setInspectorJsonMode(false);
    } catch {
      setInspectorJsonMode(false);
    }
  }, [inspectorOpen, focusedCell?.[0], focusedCell?.[1], edits, rows]);

  function replaceAllInPage() {
    const q = findText;
    if (!q || !table) return;
    const next = { ...edits };
    let changedCount = 0;
    for (const [r, c] of matches) {
      if (!isCellEditable(r, c)) continue;
      const cur = getCellValue(r, c);
      if (cur == null) continue;
      const updated = cur.replaceAll(q, replaceText);
      if (updated === cur) continue;
      const col = columns[c];
      const base = next[r] ?? original(r);
      const values = { ...base.values, [col]: updated };
      next[r] = { ...base, values };
      changedCount++;
    }
    if (changedCount) update(next);
  }

  const activeFormRow = selected !== undefined && ids.includes(selected) ? selected : ids[0];
  const activeFormPos = activeFormRow !== undefined ? ids.indexOf(activeFormRow) : -1;

  useEffect(() => {
    setJsonDraft(null);
    setJsonErr("");
  }, [activeFormRow, rows, formView]);

  const colStats = useMemo(() => {
    if (!focusedCell) return null;
    const colIdx = focusedCell[1];
    const targetIds = selectedRows.size > 1 ? Array.from(selectedRows) : ids;
    const vals = targetIds.map((r) => getCellValue(r, colIdx));
    const s = computeNumericStats(vals);
    return s.numCount > 0 ? { col: columns[colIdx], ...s } : null;
  }, [focusedCell?.[1], selectedRows.size, ids.length, edits, rows]);

  return (
    <section
      className="db-grid-wrap"
      data-density={density}
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && table) {
          e.preventDefault();
          e.stopPropagation();
          if (!dialog && !preview) void save();
        }
        if ((e.ctrlKey || e.metaKey) && ["f", "h"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen((v) => !v);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !cell && !dialog && table) {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey) redoEdit();
          else undoEdit();
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !cell && !dialog && table) {
          e.preventDefault();
          e.stopPropagation();
          redoEdit();
        }
      }}
    >
      {(tools || toolsRight || columns.length > 0) && (
        <div className="db-tools db-row-tools">
          {tools}
          {columns.length > 0 && (
            <>
              <button
                type="button"
                className={"pill" + (findOpen ? " primary" : "")}
                title="表内查找 (Ctrl+F)"
                onClick={() => setFindOpen((v) => !v)}
              >
                <Search size={14} /> 查找
              </button>
              <button
                type="button"
                className={"pill" + (chartView || frozenCount > 0 || hiddenCols.size > 0 ? " primary" : "")}
                title="列显示、冻结、图表、行密度与值查看器"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setViewMenu({ x: r.left, y: r.bottom });
                }}
              >
                <Columns3 size={14} /> 视图 ▾
              </button>
              <ActionMenu
                label="视图选项"
                contextOnly
                context={viewMenu}
                onDismiss={() => setViewMenu(undefined)}
                items={[
                  {
                    label: hiddenCols.size ? `列显示设置（已隐藏 ${hiddenCols.size} 列）` : "列显示设置",
                    action: () => setColsModal(true),
                  },
                  {
                    label: frozenCount > 0 ? "取消冻结首列" : "冻结首列",
                    action: () => setFrozenCount((n) => (n > 0 ? 0 : 1)),
                  },
                  {
                    label: formView ? "切换为网格视图" : "切换为单条 JSON 视图",
                    separated: true,
                    action: () => {
                      setChartView(false);
                      setFormView((v) => !v);
                    },
                  },
                  {
                    label: chartView ? "返回数据表格" : "图表预览",
                    action: () => {
                      setFormView(false);
                      setChartView((v) => !v);
                    },
                  },
                  {
                    label: inspectorOpen ? "隐藏右侧值查看器" : "打开右侧值查看器",
                    action: () => setInspectorOpen((v) => !v),
                  },
                  {
                    label: `行高密度：紧凑${density === "compact" ? " ✓" : ""}`,
                    separated: true,
                    action: () => setDensity("compact"),
                  },
                  {
                    label: `行高密度：标准${density === "normal" ? " ✓" : ""}`,
                    action: () => setDensity("normal"),
                  },
                  {
                    label: `行高密度：舒适${density === "comfortable" ? " ✓" : ""}`,
                    action: () => setDensity("comfortable"),
                  },
                ]}
              />
              {(sort?.count ?? 0) > 0 && sort?.clear && (
                <button
                  type="button"
                  className="pill"
                  disabled={sort.disabled}
                  title="清除当前所有列排序"
                  onClick={sort.clear}
                >
                  清除排序 ({sort.count})
                </button>
              )}
            </>
          )}
          {toolsRight && <div className="db-row-tools-right">{toolsRight}</div>}
        </div>
      )}
      {belowTools}
      {selectedRows.size > 1 && (
        <div className="db-batch-bar">
          <span>已多选 {selectedRows.size} 行</span>
          <button type="button" className="pill" onClick={() => copySelectedRows("csv")}>
            复制 CSV
          </button>
          <button type="button" className="pill" onClick={() => copySelectedRows("json")}>
            复制 JSON
          </button>
          {table && (
            <>
              <button type="button" className="pill" onClick={() => copySelectedRows("sql")}>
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
              <button type="button" className="pill primary" disabled={saving} onClick={() => batchFillSelected(batchVal)}>
                批量填充
              </button>
              <button type="button" className="pill" disabled={saving} onClick={() => batchFillSelected(null)}>
                批量 NULL
              </button>
              <button type="button" className="pill danger" disabled={saving} onClick={batchDeleteSelected}>
                批量删除
              </button>
            </>
          )}
          <button type="button" className="pill" onClick={() => setSelectedRows(new Set())}>
            取消多选
          </button>
        </div>
      )}
      {findOpen && (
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
              if (e.key === "Escape") setFindOpen(false);
              if (e.key === "Enter" && matches.length) {
                e.preventDefault();
                const next = e.shiftKey
                  ? (findIdx - 1 + matches.length) % matches.length
                  : (findIdx + 1) % matches.length;
                setFindIdx(next);
                select(matches[next][0]);
                setFocusedCell(matches[next]);
              }
            }}
          />
          <span className="db-find-count">
            {matches.length ? `${findIdx + 1} / ${matches.length}` : findText.trim() ? "0 匹配" : ""}
          </span>
          <IconButton
            label="上一个匹配"
            disabled={!matches.length}
            onClick={() => {
              const next = (findIdx - 1 + matches.length) % matches.length;
              setFindIdx(next);
              select(matches[next][0]);
              setFocusedCell(matches[next]);
            }}
          >
            <ChevronUp size={14} />
          </IconButton>
          <IconButton
            label="下一个匹配"
            disabled={!matches.length}
            onClick={() => {
              const next = (findIdx + 1) % matches.length;
              setFindIdx(next);
              select(matches[next][0]);
              setFocusedCell(matches[next]);
            }}
          >
            <ChevronDown size={14} />
          </IconButton>
          {table && (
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
                disabled={!matches.length || saving}
                onClick={replaceAllInPage}
              >
                全部替换
              </button>
            </>
          )}
          <IconButton label="关闭查找" onClick={() => setFindOpen(false)}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      <div className="db-grid-body">
        {chartView ? (
          <Suspense fallback={<p className="db-inspector-empty">正在加载图表…</p>}>
            <ChartView columns={columns} rows={ids.map((i) => columns.map((_, j) => getCellValue(i, j)))} />
          </Suspense>
        ) : formView && activeFormRow !== undefined ? (
          (() => {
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
            const canEditRow = Boolean(table && (editable || edits[activeFormRow]?.kind === "insert"));
            const applyJsonToRow = () => {
              setJsonErr("");
              try {
                const parsed = JSON.parse(displayJson);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                  setJsonErr("根节点必须是 JSON 对象（{ ... }）");
                  return;
                }
                const next = { ...edits };
                const base = edits[activeFormRow] ?? original(activeFormRow);
                const values = { ...base.values };
                let touched = false;
                for (const j of visibleIndices) {
                  const colName = columns[j];
                  if (!Object.hasOwn(parsed, colName) || !isCellEditable(activeFormRow, j)) continue;
                  const nextVal = (parsed as Record<string, unknown>)[colName];
                  const serialized =
                    nextVal === null || nextVal === undefined
                      ? null
                      : typeof nextVal === "object"
                        ? JSON.stringify(nextVal)
                        : String(nextVal);
                  if (serialized !== getCellValue(activeFormRow, j)) {
                    touched = true;
                    const raw = rows[activeFormRow]?.[j];
                    values[colName] = serialized;
                    if (base.kind === "update" && serialized === raw) delete values[colName];
                  }
                }
                if (touched) {
                  if (base.kind === "update" && !Object.keys(values).length) delete next[activeFormRow];
                  else next[activeFormRow] = { ...base, values };
                  update(next);
                }
                setJsonDraft(null);
              } catch (e) {
                setJsonErr("JSON 格式错误：" + String(e));
              }
            };
            return (
              <div className="db-form-view db-json-row-view">
                <div className="db-form-nav">
                  <div className="db-json-row-nav-left">
                    <span>
                      第 {activeFormPos + 1} / {ids.length} 行
                      {edits[activeFormRow]?.kind === "insert" ? "（新增）" : ""}
                    </span>
                    <IconButton
                      label="上一行"
                      disabled={activeFormPos <= 0}
                      onClick={() => {
                        setJsonDraft(null);
                        setJsonErr("");
                        select(ids[activeFormPos - 1]);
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
                        select(ids[activeFormPos + 1]);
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
                          .catch((e) => fail(String(e)));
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
          })()
        ) : (
          <div
            ref={gridScrollRef}
            className="db-grid"
            onScroll={(e) => {
              if (!virtualEnabled) return;
              const el = e.currentTarget;
              setScrollTop(el.scrollTop);
              if (el.clientHeight > 0 && el.clientHeight !== viewportHeight) {
                setViewportHeight(el.clientHeight);
              }
            }}
          >
            <table
              style={{
                tableLayout: "fixed",
                width: 48 + visibleIndices.reduce((sum, j) => sum + width(j), 0),
              }}
            >
              <colgroup>
                <col style={{ width: 48 }} />
                {visibleIndices.map((j) => (
                  <col key={j} style={{ width: width(j) }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th>#</th>
                  {visibleIndices.map((j, visIdx) => {
                    const name = columns[j];
                    const colType = columnTypes?.[name];
                    const stickyLeft = stickyOffset(visIdx);
                    return (
                      <th
                        key={j}
                        aria-sort={sort?.direction(name)}
                        data-frozen={stickyLeft !== undefined || undefined}
                        style={stickyLeft !== undefined ? { position: "sticky", left: stickyLeft, zIndex: 3 } : undefined}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setMenu({
                            x: e.clientX,
                            y: e.clientY,
                            items: [
                              {
                                label: "复制列名",
                                action: () => void writeText(name).catch((err) => fail(String(err))),
                              },
                              {
                                label: frozenCount > visIdx ? "取消冻结列" : `冻结至此列 (前 ${visIdx + 1} 列)`,
                                separated: true,
                                action: () => setFrozenCount(frozenCount > visIdx ? 0 : visIdx + 1),
                              },
                              { label: "自适应此列宽", action: () => autoFitColumn(j) },
                              {
                                label: "隐藏此列",
                                separated: true,
                                disabled: visibleIndices.length <= 1,
                                action: () =>
                                  setHiddenCols((old) => {
                                    const next = new Set(old);
                                    if (columns.length - next.size > 1) next.add(j);
                                    return next;
                                  }),
                              },
                              {
                                label: "仅显示此列",
                                action: () =>
                                  setHiddenCols(new Set(columns.map((_, idx) => idx).filter((idx) => idx !== j))),
                              },
                              ...(hiddenCols.size > 0
                                ? [{ label: "显示全部列", action: () => setHiddenCols(new Set()) }]
                                : []),
                            ],
                          });
                        }}
                      >
                        <div className="db-width">
                          {sort ? (
                            <button
                              disabled={sort.disabled}
                              title={name + (colType ? ` (${colType})` : "") + " · Shift+点击可多列排序"}
                              onClick={(e) => sort.toggle(name, e.shiftKey)}
                            >
                              {name}
                              {colType && <small className="db-col-type">{colType.replace(/\(.+\)/, "")}</small>}
                              {sort.direction(name) === "ascending"
                                ? ` ${(sort.count ?? 0) > 1 && sort.order?.(name) ? sortBadge(sort.order(name)) : ""}▲`
                                : sort.direction(name) === "descending"
                                  ? ` ${(sort.count ?? 0) > 1 && sort.order?.(name) ? sortBadge(sort.order(name)) : ""}▼`
                                  : ""}
                            </button>
                          ) : (
                            <span title={colType || name}>
                              {name}
                              {colType && <small className="db-col-type">{colType.replace(/\(.+\)/, "")}</small>}
                            </span>
                          )}
                          <span
                            className="db-col-grip"
                            title="拖动调整列宽，双击自适应"
                            onDoubleClick={() => autoFitColumn(j)}
                            onPointerDown={(e) => {
                              const grip = e.currentTarget;
                              const start = e.clientX;
                              const cells = grip.closest("tr")!.cells;
                              const measured = Array.from(cells, (col) => col.getBoundingClientRect().width).slice(1);
                              const base = measured[visIdx] || width(j);
                              grip.setPointerCapture(e.pointerId);
                              grip.onpointermove = (move) => {
                                const size = Math.max(80, Math.min(Math.max(base, 1024), base + move.clientX - start));
                                setWidths((old) => {
                                  const next = (old ?? columns.map((_, idx) => width(idx))).slice();
                                  next[j] = size;
                                  return next;
                                });
                              };
                              grip.onlostpointercapture = () => {
                                grip.onpointermove = null;
                              };
                            }}
                          />
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {virtualEnabled && vWin.offsetTop > 0 && (
                  <tr aria-hidden="true" style={{ height: vWin.offsetTop }}>
                    <td colSpan={visibleIndices.length + 1} style={{ padding: 0, border: 0 }} />
                  </tr>
                )}
                {renderedIds.map((i) => {
                  const edit = edits[i];
                  return (
                    <tr
                      key={i}
                      aria-selected={selected === i || selectedRows.has(i)}
                      data-edit={edit?.kind}
                      onClick={(e) => handleRowClick(i, e)}
                    >
                      <td style={frozenCount > 0 ? { position: "sticky", left: 0, zIndex: 2 } : undefined}>
                        {edit?.kind === "insert" ? "+" : (offset ?? 0) + i + 1}
                      </td>
                      {visibleIndices.map((j, visIdx) => {
                        const stickyLeft = stickyOffset(visIdx);
                        const name = columns[j];
                        const dirty = edit && Object.hasOwn(edit.values, name);
                        const value = dirty ? edit.values[name] : (rows[i]?.[j] ?? null);
                        const canEdit = isCellEditable(i, j);
                        const isMatch = findOpen && matchSet.has(`${i}:${j}`);
                        const isCurrentMatch =
                          isMatch && matches[findIdx]?.[0] === i && matches[findIdx]?.[1] === j;

                        function change(v: string | null) {
                          setCellValue(i, j, v);
                        }
                        function expandCell() {
                          showError("");
                          const text = value ?? "";
                          setDialogJsonMode(isJsonLike(columnTypes?.[name], text));
                          setDialog({ name, text, apply: change });
                        }
                        function context(e: React.MouseEvent) {
                          e.preventDefault();
                          e.stopPropagation();
                          select(i);
                          setFocusedCell([i, j]);
                          const copy = (text: () => string) => {
                            try {
                              void writeText(text()).catch((e) => fail(String(e)));
                            } catch (e) {
                              fail(String(e));
                            }
                          };
                          const row = columns.map((n, k) =>
                            edit && Object.hasOwn(edit.values, n) ? edit.values[n] : (rows[i]?.[k] ?? null),
                          );
                          const single = { ...page, rows: [row] };
                          const whereCond =
                            value == null
                              ? quoteIdent(p, name) + " IS NULL"
                              : quoteIdent(p, name) + " = " + sqlLiteral(value);
                          const items: MenuItem[] = [
                            {
                              label: canEdit ? "编辑单元格" : "查看单元格",
                              action: canEdit ? expandCell : activate,
                            },
                            {
                              label: "在值查看器中打开",
                              action: () => {
                                setFocusedCell([i, j]);
                                setInspectorOpen(true);
                              },
                            },
                            { label: "设为 NULL", disabled: !canEdit, action: () => change(null) },
                            { label: "设为空字符串", disabled: !canEdit, action: () => change("") },
                            {
                              label: "设为当前时间",
                              disabled: !canEdit,
                              action: () => change(nowTimestamp()),
                            },
                          ];
                          const fk = foreignKeys?.[name];
                          if (fk && onJumpFk && value != null) {
                            items.push({
                              label: `跳转到 ${fk.refTable}.${fk.refCol}`,
                              separated: true,
                              action: () => onJumpFk(fk.refTable, fk.refCol, value),
                            });
                          }
                          if (onQuickFilter) {
                            items.push(
                              value == null
                                ? {
                                    label: "以此值筛选 (IS NULL)",
                                    separated: true,
                                    action: () => onQuickFilter(name, "is_null", ""),
                                  }
                                : {
                                    label: "以此值筛选 (=)",
                                    separated: true,
                                    action: () => onQuickFilter(name, "equals", value),
                                  },
                            );
                            if (value != null) {
                              items.push({
                                label: "排除此值 (!=)",
                                action: () => onQuickFilter(name, "not_equals", value),
                              });
                            }
                          }
                          items.push(
                            { label: "复制单元格", separated: true, action: () => copy(() => value ?? "NULL") },
                            {
                              label: "复制整行",
                              action: () => copy(() => row.map((v) => v ?? "NULL").join("\t")),
                            },
                            { label: "复制为 CSV", action: () => copy(() => resultCsv(single)) },
                            {
                              label: "复制为 JSON",
                              action: () =>
                                copy(() =>
                                  JSON.stringify(
                                    Object.fromEntries(columns.map((c, idx) => [c, row[idx]])),
                                    null,
                                    2,
                                  ),
                                ),
                            },
                            { label: "复制为 WHERE 条件", action: () => copy(() => whereCond) },
                          );
                          if (table) {
                            const pkWhere = keys.length
                              ? keys
                                  .map((k) => {
                                    const idx = columns.indexOf(k);
                                    return quoteIdent(p, k) + " = " + sqlLiteral(row[idx] ?? null);
                                  })
                                  .join(" AND ")
                              : whereCond;
                            const updateSql = `UPDATE ${ident(p, table)} SET ${quoteIdent(p, name)} = ${sqlLiteral(value)} WHERE ${pkWhere};`;
                            items.push(
                              { label: "复制为 INSERT", action: () => copy(() => inserts(p, table, single)) },
                              { label: "复制为 UPDATE", action: () => copy(() => updateSql) },
                              {
                                label: "克隆此行",
                                separated: true,
                                disabled: saving,
                                action: () => {
                                  const cloned: Values = {};
                                  columns.forEach((col, idx) => {
                                    if (!keys.includes(col)) cloned[col] = row[idx];
                                  });
                                  insert(cloned);
                                },
                              },
                              {
                                label: "删除行",
                                danger: true,
                                disabled:
                                  saving || edit?.kind === "delete" || (!editable && edit?.kind !== "insert"),
                                action: () => remove(i),
                              },
                            );
                          }
                          setMenu({ x: e.clientX, y: e.clientY, items });
                        }
                        function activate() {
                          snapshot.current = edits;
                          if (canEdit && value && (value.length > 160 || /[\r\n]|^\s*[\[{]/.test(value)))
                            expandCell();
                          else if (canEdit) setCell([i, j]);
                          else {
                            let formatted = value ?? "NULL";
                            try {
                              formatted = JSON.stringify(JSON.parse(formatted), null, 2);
                            } catch {
                              /* 非合法 JSON，保持原始文本展示 */
                            }
                            inspect(formatted);
                          }
                        }
                        const explainWarn =
                          !table && columns.includes("type") && columns.includes("Extra")
                            ? name === "type" && value === "ALL"
                              ? "danger"
                              : name === "Extra" && value && /Using filesort|Using temporary/i.test(value)
                                ? "warn"
                                : undefined
                            : undefined;
                        return (
                          <td
                            key={j}
                            tabIndex={visIdx === 0 && i === (selected ?? ids[0]) ? 0 : -1}
                            title={value ?? "NULL"}
                            data-dirty={dirty}
                            data-explain-warn={explainWarn}
                            data-frozen={stickyLeft !== undefined || undefined}
                            style={stickyLeft !== undefined ? { position: "sticky", left: stickyLeft, zIndex: 1 } : undefined}
                            data-match={isMatch || undefined}
                            data-match-current={isCurrentMatch || undefined}
                            onContextMenu={context}
                            onClick={() => setFocusedCell([i, j])}
                            onDoubleClick={activate}
                            onFocus={() => {
                              select(i);
                              setFocusedCell([i, j]);
                            }}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === "Enter" || e.key === "F2") {
                                e.preventDefault();
                                activate();
                                return;
                              }
                              const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
                              const dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
                              if (!dx && !dy) return;
                              e.preventDefault();
                              const tr = e.currentTarget.parentElement as HTMLTableRowElement;
                              const next = (tr.parentElement as HTMLTableSectionElement).rows[
                                tr.sectionRowIndex + dy
                              ];
                              if (visIdx + dx >= 0) next?.cells[visIdx + dx + 1]?.focus();
                            }}
                          >
                            {cell?.[0] === i && cell[1] === j ? (
                              <input
                                autoFocus
                                readOnly={saving}
                                aria-label={name}
                                value={value ?? ""}
                                onBlur={() =>
                                  setCell((prev) => (prev?.[0] === i && prev[1] === j ? undefined : prev))
                                }
                                onChange={(e) => change(e.target.value)}
                                onKeyDown={(e) => {
                                  if (saving || e.nativeEvent.isComposing) return;
                                  if (e.key === "Enter" || e.key === "Tab") {
                                    const d = e.shiftKey ? -1 : 1;
                                    let idx =
                                      ids.indexOf(i) * columns.length +
                                      j +
                                      d * (e.key === "Enter" ? columns.length : 1);
                                    while (idx >= 0 && idx < ids.length * columns.length) {
                                      const r = ids[Math.floor(idx / columns.length)],
                                        k = idx % columns.length;
                                      const values = edits[r]?.values;
                                      const next =
                                        (values && Object.hasOwn(values, columns[k])
                                          ? values[columns[k]]
                                          : rows[r]?.[k]) ?? "";
                                      if (
                                        edits[r]?.kind !== "delete" &&
                                        (editable || edits[r]?.kind === "insert") &&
                                        !next.includes("\ufffd") &&
                                        !next.startsWith("<BLOB ")
                                      ) {
                                        e.preventDefault();
                                        snapshot.current = edits;
                                        select(r);
                                        if (next.length > 160 || /[\r\n]/.test(next)) {
                                          const tr = e.currentTarget.closest("tbody")?.rows[ids.indexOf(r)];
                                          tr?.cells[k + 1]?.focus();
                                          setCell(undefined);
                                        } else setCell([r, k]);
                                        return;
                                      }
                                      idx += d * (e.key === "Enter" ? columns.length : 1);
                                    }
                                  }
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    if (!snapshot.current[i] && edit?.kind === "insert")
                                      setExtra(extra.filter((n) => n !== i));
                                    update(snapshot.current);
                                  }
                                  if (e.key === "Enter" || e.key === "Tab" || e.key === "Escape") {
                                    e.preventDefault();
                                    setCell(undefined);
                                    e.currentTarget.parentElement?.focus();
                                  }
                                  if (e.key === "Delete" && e.ctrlKey) change(null);
                                }}
                              />
                            ) : (
                              (value ?? <em>NULL</em>)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {virtualEnabled && bottomSpacer > 0 && (
                  <tr aria-hidden="true" style={{ height: bottomSpacer }}>
                    <td colSpan={visibleIndices.length + 1} style={{ padding: 0, border: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
            {!ids.length && <p>{page.affected == null ? "无结果" : "影响 " + page.affected + " 行"}</p>}
          </div>
        )}
        {inspectorOpen && (
          <aside className="db-value-inspector" aria-label="值查看器">
            <header className="db-inspector-head">
              <strong>
                {focusedCell ? columns[focusedCell[1]] : "值查看器"}
              </strong>
              <div>
                <IconButton
                  label="复制值"
                  disabled={!focusedCell}
                  onClick={() => void writeText(inspectorDraft).catch((e) => fail(String(e)))}
                >
                  <Copy size={13} />
                </IconButton>
                <IconButton label="关闭值查看器" onClick={() => setInspectorOpen(false)}>
                  <X size={13} />
                </IconButton>
              </div>
            </header>
            {focusedCell ? (
              <>
                <div className="db-inspector-actions">
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      try {
                        setInspectorDraft(JSON.stringify(JSON.parse(inspectorDraft), null, 2));
                        setInspectorError("");
                      } catch {
                        setInspectorError("非有效 JSON");
                      }
                    }}
                  >
                    格式化 JSON
                  </button>
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      try {
                        setInspectorDraft(JSON.stringify(JSON.parse(inspectorDraft)));
                        setInspectorError("");
                      } catch {
                        setInspectorError("非有效 JSON");
                      }
                    }}
                  >
                    压缩
                  </button>
                  <button
                    type="button"
                    className={"pill" + (inspectorHex ? " primary" : "")}
                    onClick={() => setInspectorHex((v) => !v)}
                  >
                    Hex
                  </button>
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      const decoded = tryDecodeBase64Text(inspectorDraft);
                      if (decoded != null) {
                        setInspectorDraft(decoded);
                        setInspectorError("");
                      } else setInspectorError("非有效 UTF-8 Base64");
                    }}
                  >
                    Base64 解码
                  </button>
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      const decoded = tryDecodeUrlText(inspectorDraft);
                      if (decoded != null) {
                        setInspectorDraft(decoded);
                        setInspectorError("");
                      } else setInspectorError("未检测到 URL 编码");
                    }}
                  >
                    URL 解码
                  </button>
                  {isCellEditable(focusedCell[0], focusedCell[1]) && (
                    <>
                      <button
                        type="button"
                        className="pill"
                        onClick={() => setInspectorDraft(nowTimestamp())}
                      >
                        <Clock size={12} /> 当前时间
                      </button>
                      <button
                        type="button"
                        className="pill primary"
                        onClick={() => {
                          setCellValue(focusedCell[0], focusedCell[1], inspectorDraft);
                          setInspectorError("");
                        }}
                      >
                        写回单元格
                      </button>
                    </>
                  )}
                </div>
                <div className="db-inspector-meta">
                  {inspectorDraft.length} 字符 · {new TextEncoder().encode(inspectorDraft).length} 字节
                  {formatUnixTimestamp(inspectorDraft) ? ` · 时间戳: ${formatUnixTimestamp(inspectorDraft)}` : ""}
                </div>
                {inspectorError && <div className="db-inspector-err">{inspectorError}</div>}
                {isImagePreviewable(inspectorDraft) && !inspectorHex && (
                  <div className="db-inspector-img">
                    <img src={inspectorDraft.trim()} alt="单元格图片预览" />
                  </div>
                )}
                {inspectorHex ? (
                  <pre className="db-redis-hex">{toHex(inspectorDraft)}</pre>
                ) : inspectorJsonMode ? (
                  <Suspense fallback={<textarea className="db-inspector-text" value={inspectorDraft} readOnly />}>
                    <JsonEditor
                      value={inspectorDraft}
                      readOnly={!isCellEditable(focusedCell[0], focusedCell[1])}
                      onChange={setInspectorDraft}
                    />
                  </Suspense>
                ) : (
                  <textarea
                    className="db-inspector-text"
                    spellCheck={false}
                    readOnly={!isCellEditable(focusedCell[0], focusedCell[1])}
                    value={inspectorDraft}
                    onChange={(e) => setInspectorDraft(e.target.value)}
                  />
                )}
              </>
            ) : (
              <p className="db-inspector-empty">点击任意单元格即可查看或格式化编辑完整内容</p>
            )}
          </aside>
        )}
      </div>
      {(table || footer || columns.length > 0) && (
        <footer className="db-grid-footer">
          {table && (
            <div className="db-edit-group">
              <IconButton label="新增行" disabled={saving || !columns.length} onClick={() => insert()}>
                <Plus size={15} />
              </IconButton>
              <IconButton
                label="删除行"
                disabled={
                  saving || selected === undefined || (!editable && edits[selected]?.kind !== "insert")
                }
                onClick={() => remove(selected!)}
              >
                <Minus size={15} />
              </IconButton>
              <IconButton
                label="保存变更"
                disabled={saving || !Object.keys(edits).length}
                onClick={() => void save()}
              >
                <Save size={15} />
              </IconButton>
              <IconButton
                label="预览 SQL"
                disabled={saving || !Object.keys(edits).length}
                onClick={() => void submit(true)}
              >
                <FileCode2 size={15} />
              </IconButton>
              <IconButton label="放弃变更" disabled={saving || !Object.keys(edits).length} onClick={discard}>
                <Undo2 size={15} />
              </IconButton>
              <IconButton label="撤销上一步 (Ctrl+Z)" disabled={saving || !undoStack.length} onClick={undoEdit}>
                <Undo2 size={14} />
              </IconButton>
              <IconButton label="重做 (Ctrl+Y)" disabled={saving || !redoStack.length} onClick={redoEdit}>
                <Redo2 size={14} />
              </IconButton>
              {!!Object.keys(edits).length && <span>{Object.keys(edits).length} 行待提交</span>}
            </div>
          )}
          {colStats && (
            <span className="db-stats-pill" title={`${colStats.col} 数值统计`}>
              {colStats.col}: 计数 {colStats.numCount} · 和 {Number(colStats.sum.toFixed(2))} · 均{" "}
              {Number(colStats.avg.toFixed(2))} · [{colStats.min} ~ {colStats.max}]
            </span>
          )}
          {footer}
          {columns.length > 0 && (
            <div className="db-footer-views">
              <IconButton
                label={formView ? "切换网格视图" : "单条 JSON 视图"}
                onClick={() => {
                  setChartView(false);
                  setJsonDraft(null);
                  setJsonErr("");
                  setFormView((v) => !v);
                }}
              >
                <LayoutList size={14} />
              </IconButton>
              <IconButton
                label="值查看器"
                onClick={() => setInspectorOpen((v) => !v)}
              >
                <PanelRight size={14} />
              </IconButton>
            </div>
          )}
        </footer>
      )}
      {sqlPreview && (
        <div className="db-sql-statusbar">
          <code title={sqlPreview}>{sqlPreview.replace(/\s+/g, " ").trim()}</code>
          <button
            type="button"
            className="db-sql-copy-btn"
            title="复制当前执行 SQL"
            onClick={() => {
              void writeText(sqlPreview)
                .then(() => {
                  setSqlCopied(true);
                  setTimeout(() => setSqlCopied(false), 1200);
                })
                .catch((e) => fail(String(e)));
            }}
          >
            <Copy size={12} /> {sqlCopied ? "已复制" : "复制"}
          </button>
        </div>
      )}
      <ActionMenu
        contextOnly
        label="单元格操作"
        context={menu}
        items={menu?.items ?? []}
        onDismiss={() => setMenu(undefined)}
      />
      {colsModal && (
        <DbGridColsModal
          columns={columns}
          hiddenCols={hiddenCols}
          setHiddenCols={setHiddenCols}
          onClose={() => setColsModal(false)}
        />
      )}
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
          title={"提交到 " + targetLabel(p) + " / " + table}
          dismiss={() => {
            if (!saving) setPreview(undefined);
          }}
        >
          <pre className="command-output">{preview}</pre>
          <footer className="dialog-actions">
            <button className="pill" disabled={saving} onClick={() => setPreview(undefined)}>
              取消
            </button>
            <button className="pill primary" disabled={saving} onClick={() => void submit(false)}>
              提交
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
