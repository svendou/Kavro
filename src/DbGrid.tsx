import { useRef, useState } from "react";
import { Minus, Plus, Save, Undo2 } from "lucide-react";
import { IconButton, Modal } from "./ui";
import { request } from "./data";
import { targetLabel, wire, type Page, type Target } from "./dbClient";

type Values = Record<string, string | null>;
type Edit = { kind: "insert" | "update" | "delete"; values: Values; keys: Values };
export function DbGrid({
  page,
  p,
  table,
  keys,
  changed,
  reload,
  fail,
}: {
  page: Page;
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
  const [selected, select] = useState<number>();
  const { columns, rows } = page;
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
          return v != null && !v.includes("\ufffd") && !v.endsWith("…") && !v.startsWith("<BLOB ");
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
          void submit(true);
        }
      }}
    >
      {table && (
        <div className="db-tools">
          <IconButton label="新增行" disabled={saving || !columns.length} onClick={insert}>
            <Plus size={15} />
          </IconButton>
          <IconButton
            label="删除行"
            disabled={saving || selected === undefined || (!editable && edits[selected]?.kind !== "insert")}
            onClick={() => remove(selected!)}
          >
            <Minus size={15} />
          </IconButton>
          <IconButton
            label="保存变更"
            disabled={saving || !Object.keys(edits).length}
            onClick={() => void submit(true)}
          >
            <Save size={15} />
          </IconButton>
          <IconButton label="放弃变更" disabled={saving || !Object.keys(edits).length} onClick={discard}>
            <Undo2 size={15} />
          </IconButton>
          {!!Object.keys(edits).length && <span>{Object.keys(edits).length} 行待提交</span>}
        </div>
      )}
      <div className="db-grid">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {columns.map((name, j) => (
                <th key={j}>
                  <div className="db-width">{name}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ids.map((i) => {
              const edit = edits[i];
              return (
                <tr key={i} aria-selected={selected === i} data-edit={edit?.kind} onClick={() => select(i)}>
                  <td>{edit?.kind === "insert" ? "+" : i + 1}</td>
                  {columns.map((name, j) => {
                    const dirty = edit && Object.hasOwn(edit.values, name);
                    const value = dirty ? edit.values[name] : (rows[i]?.[j] ?? null);
                    const raw = rows[i]?.[j];
                    const incomplete =
                      raw != null &&
                      (raw.includes("\ufffd") || raw.endsWith("…") || /^<BLOB \d+ bytes>$/.test(raw));
                    const canEdit =
                      !incomplete &&
                      !saving &&
                      table &&
                      (editable || edit?.kind === "insert") &&
                      edit?.kind !== "delete";
                    function change(v: string | null) {
                      update({
                        ...edits,
                        [i]: { ...(edit ?? original(i)), values: { ...edit?.values, [name]: v } },
                      });
                    }
                    function activate() {
                      snapshot.current = edits;
                      if (canEdit) setCell([i, j]);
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
                            aria-label={name}
                            value={value ?? ""}
                            onBlur={() => setCell(undefined)}
                            onChange={(e) => change(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                if (!snapshot.current[i] && edit?.kind === "insert")
                                  setExtra(extra.filter((n) => n !== i));
                                update(snapshot.current);
                              }
                              if (e.key === "Enter" || e.key === "Escape") {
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
