import { useEffect, useRef, useState } from "react";
import { FileCode2, Minus, Plus, Save, Undo2 } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { inserts } from "./dbDump";
import { resultCsv } from "./resultCsv";
import { ActionMenu, type MenuItem, IconButton, Modal } from "./ui";
import { request } from "./data";
import { targetLabel, wire, type Page, type Target } from "./dbClient";

type Values = Record<string, string | null>;
type Edit = { kind: "insert" | "update" | "delete"; values: Values; keys: Values };
export function DbGrid({
  tools,
  belowTools,
  footer,
  sort,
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
  belowTools?: React.ReactNode;
  footer?: React.ReactNode;
  sort?: {
    direction: (name: string) => "ascending" | "descending" | "none";
    disabled: boolean;
    toggle: (name: string) => void;
  };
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
  const [extra, setExtra] = useState<number[]>([]);
  const sequence = useRef(page.rows.length);
  const snapshot = useRef<Record<number, Edit>>({});
  const [cell, setCell] = useState<[number, number]>();
  const [detail, inspect] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] }>();
  const [dialog, setDialog] = useState<{ name: string; text: string; apply: (v: string) => void }>();
  const [formatError, showError] = useState("");
  const [selected, select] = useState<number>();
  const { columns, rows } = page;
  const [widths, setWidths] = useState<number[]>();
  const columnSignature = columns.join("\0");
  const estimate = (name: string, sample: (string | null)[]) => {
    const values = [name, ...sample.filter((v): v is string => typeof v === "string")];
    const longest = Math.max(...values.map((value) => value.split(/[\r\n]/)[0].length), 0);
    if (/^(id|count|enabled|active|status|flag|sort|order|priority)$/i.test(name)) return 88;
    if (/(date|time|created|updated|at)$/i.test(name)) return Math.min(160, Math.max(120, longest * 8 + 30));
    return Math.max(72, Math.min(320, longest * 8 + 32));
  };
  useEffect(() => {
    setWidths(columns.map((name, j) => estimate(name, rows.slice(0, 30).map((row) => row[j]))));
  }, [columnSignature]);
  const width = (j: number) => widths?.[j] ?? 160;
  const ids = Object.keys(rows).map(Number).concat(extra);
  function update(next: Record<number, Edit>) {
    setEdits(next);
    changed(!!Object.keys(next).length);
  }
  function original(i: number): Edit {
    const pk = Object.fromEntries(keys.map((k) => [k, rows[i][columns.indexOf(k)]]));
    return { kind: "update", values: {}, keys: pk };
  }
  function insert() {
    const i = sequence.current++;
    snapshot.current = edits;
    setExtra([...extra, i]);
    select(i);
    setCell([i, 0]);
    update({ ...edits, [i]: { kind: "insert", values: {}, keys: {} } });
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
    update({});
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
  return (
    <section
      className="db-grid-wrap"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && table) {
          e.preventDefault();
          e.stopPropagation();
          if (!dialog && !preview) void save();
        }
      }}
    >
      {tools && <div className="db-tools db-row-tools">{tools}</div>}
      {belowTools}
      <div className="db-grid">
        <table
          style={{
            tableLayout: "fixed",
            width: 48 + columns.reduce((sum, _, j) => sum + width(j), 0),
          }}
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {columns.map((_, j) => (
              <col key={j} style={{ width: width(j) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th>#</th>
              {columns.map((name, j) => (
                <th key={j} aria-sort={sort?.direction(name)}>
                  <div className="db-width">
                    {sort ? (
                      <button disabled={sort.disabled} title={name} onClick={() => sort.toggle(name)}>
                        {name}
                        {sort.direction(name) === "ascending"
                          ? " ▲"
                          : sort.direction(name) === "descending"
                            ? " ▼"
                            : ""}
                      </button>
                    ) : (
                      name
                    )}
                    <span
                      className="db-col-grip"
                      onPointerDown={(e) => {
                        const grip = e.currentTarget;
                        const start = e.clientX;
                        const cells = grip.closest("tr")!.cells;
                        // Freeze the distributed widths so only the dragged column changes.
                        const measured = Array.from(cells, (col) => col.getBoundingClientRect().width).slice(1);
                        const base = measured[j] || width(j);
                        grip.setPointerCapture(e.pointerId);
                        grip.onpointermove = (move) => {
                          const size = Math.max(80, Math.min(Math.max(base, 1024), base + move.clientX - start));
                          const next = measured.slice();
                          next[j] = size;
                          setWidths(next);
                        };
                        grip.onlostpointercapture = () => {
                          grip.onpointermove = null;
                        };
                      }}
                    />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ids.map((i) => {
              const edit = edits[i];
              return (
                <tr key={i} aria-selected={selected === i} data-edit={edit?.kind} onClick={() => select(i)}>
                  <td>{edit?.kind === "insert" ? "+" : (offset ?? 0) + i + 1}</td>
                  {columns.map((name, j) => {
                    const dirty = edit && Object.hasOwn(edit.values, name);
                    const value = dirty ? edit.values[name] : (rows[i]?.[j] ?? null);
                    const raw = rows[i]?.[j];
                    const incomplete =
                      raw != null && (raw.includes("\ufffd") || /^<BLOB \d+ bytes>$/.test(raw));
                    const canEdit =
                      !incomplete &&
                      !saving &&
                      table &&
                      (editable || edit?.kind === "insert") &&
                      edit?.kind !== "delete";
                    function change(v: string | null) {
                      const next = { ...edits };
                      const base = edit ?? original(i);
                      const values = { ...base.values, [name]: v };
                      if (base.kind === "update" && v === raw) delete values[name];
                      if (base.kind === "update" && !Object.keys(values).length) delete next[i];
                      else next[i] = { ...base, values };
                      update(next);
                    }
                    function expandCell() {
                      showError("");
                      setDialog({ name, text: value ?? "", apply: change });
                    }
                    function context(e: React.MouseEvent) {
                      e.preventDefault();
                      e.stopPropagation();
                      select(i);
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
                      const items: MenuItem[] = [
                        {
                          label: canEdit ? "编辑单元格" : "查看单元格",
                          action: canEdit ? expandCell : activate,
                        },
                        { label: "设为 NULL", disabled: !canEdit, action: () => change(null) },
                        { label: "复制单元格", separated: true, action: () => copy(() => value ?? "NULL") },
                        {
                          label: "复制整行",
                          action: () => copy(() => row.map((v) => v ?? "NULL").join("\t")),
                        },
                        { label: "复制为 CSV", action: () => copy(() => resultCsv(single)) },
                      ];
                      if (table)
                        items.push(
                          { label: "复制为 INSERT", action: () => copy(() => inserts(p, table, single)) },
                          {
                            label: "删除行",
                            separated: true,
                            danger: true,
                            disabled:
                              saving || edit?.kind === "delete" || (!editable && edit?.kind !== "insert"),
                            action: () => remove(i),
                          },
                        );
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
                        } catch {}
                        inspect(formatted);
                      }
                    }
                    return (
                      <td
                        key={j}
                        tabIndex={j === 0 && i === (selected ?? ids[0]) ? 0 : -1}
                        title={value ?? "NULL"}
                        data-dirty={dirty}
                        onContextMenu={context}
                        onDoubleClick={activate}
                        onFocus={() => select(i)}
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
                          if (j + dx >= 0) next?.cells[j + dx + 1]?.focus();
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
                                  const next = (values && Object.hasOwn(values, columns[k])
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
          </tbody>
        </table>
        {!ids.length && <p>{page.affected == null ? "无结果" : "影响 " + page.affected + " 行"}</p>}
      </div>
      {(table || footer) && (
        <footer className="db-grid-footer">
          {table && (
            <div className="db-edit-group">
              <IconButton label="新增行" disabled={saving || !columns.length} onClick={insert}>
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
              {!!Object.keys(edits).length && <span>{Object.keys(edits).length} 行待提交</span>}
            </div>
          )}
          {footer}
        </footer>
      )}
      <ActionMenu
        contextOnly
        label="单元格操作"
        context={menu}
        items={menu?.items ?? []}
        onDismiss={() => setMenu(undefined)}
      />
      {dialog && (
        <Modal title={"编辑单元格 · " + dialog.name} dismiss={() => setDialog(undefined)}>
          <div className="dialog-content">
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
            {formatError && <div role="alert">{formatError}</div>}
          </div>
          <footer className="dialog-actions">
            <button
              className="pill"
              onClick={() => {
                try {
                  const parsed = JSON.parse(dialog.text, (_, v) => {
                    if (typeof v === "number" && !Number.isSafeInteger(v)) throw Error();
                    return v;
                  });
                  setDialog({ ...dialog, text: JSON.stringify(parsed, null, 2) });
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
      )}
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
