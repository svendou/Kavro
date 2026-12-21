import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Compartment } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { editorTheme, loadSqlLanguage } from "./codeEditor";
import { IconButton, Modal } from "./ui";
import { Pencil, Trash2, Check, History, Star, AlignLeft, Play } from "lucide-react";
import { driver } from "./dbProfiles";
import { scope, type Target } from "./dbClient";

const recent = new Map<string, string[]>();
export function DbSql({
  p,
  tables,
  seed,
  execute,
  busy,
  fail,
}: {
  p: Target;
  tables?: string[];
  seed?: string;
  execute: (sql: string) => void;
  busy: boolean;
  fail: (e: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    lang = useRef(new Compartment());
  const [history, isHistory] = useState(false),
    [renaming, rename] = useState<string>(),
    [title, setTitle] = useState("");
  const [list, setList] = useState<string[]>();
  const identity = scope(p),
    key = "kavro-local-sql-" + identity;
  function saved(): string[] {
    try {
      const items = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(items) ? items.filter((item) => typeof item === "string") : [];
    } catch {
      return [];
    }
  }
  function titles(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(key + ":titles") ?? "{}") ?? {};
    } catch {
      return {};
    }
  }
  function storeTitle(item: string, text: string) {
    const names = titles();
    if (text.trim()) names[item] = text.trim();
    else delete names[item];
    localStorage.setItem(key + ":titles", JSON.stringify(names));
    rename(undefined);
  }
  function remove(item: string) {
    const next = list?.filter((v) => v !== item) ?? [];
    try {
      if (history) recent.set(identity, next);
      else {
        storeTitle(item, "");
        localStorage.setItem(key, JSON.stringify(next));
      }
      setList(next);
    } catch (e) {
      fail(String(e));
    }
  }
  function text() {
    const state = view.current?.state;
    return state
      ? (state.sliceDoc(state.selection.main.from, state.selection.main.to) || state.doc.toString()).trim()
      : "";
  }
  function run() {
    const sql = text();
    if (!busy && sql) {
      recent.set(
        identity,
        [sql, ...(recent.get(identity) ?? []).filter((item) => item !== sql)].slice(0, 50),
      );
      execute(sql);
    }
  }
  const current = useRef(run);
  current.current = run;
  const engine = driver(p.engine);
  const dialect = engine === "PostgreSQL" ? "postgresql" : engine === "SQLite" ? "sqlite" : "mysql";
  const tableKey = (tables ?? []).join("\0");
  const tablesRef = useRef(tables);
  tablesRef.current = tables;
  useEffect(() => {
    let cancelled = false;
    const initial = view.current?.state.doc.toString() ?? seed ?? "";
    const snapshot = tablesRef.current;
    const initialKey = (snapshot ?? []).join("\0");
    const schema = snapshot?.length ? Object.fromEntries(snapshot.map((t) => [t, [] as string[]])) : undefined;
    void loadSqlLanguage(dialect, schema).then((language) => {
      if (cancelled) return;
      const created = new EditorView({
        parent: root.current!,
        doc: initial,
        extensions: [
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                current.current();
                return true;
              },
            },
          ]),
          basicSetup,
          lang.current.of(language),
          EditorView.contentAttributes.of({ "aria-label": "SQL 编辑器" }),
          editorTheme(),
        ],
      });
      view.current = created;
      const latest = tablesRef.current;
      if ((latest ?? []).join("\0") !== initialKey) {
        const nextSchema = latest?.length ? Object.fromEntries(latest.map((t) => [t, [] as string[]])) : undefined;
        void loadSqlLanguage(dialect, nextSchema).then((nextLang) => {
          if (!cancelled && view.current === created) {
            created.dispatch({ effects: lang.current.reconfigure(nextLang) });
          }
        });
      }
    });
    return () => {
      cancelled = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [dialect, identity]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let cancelled = false;
    const schema = tables?.length ? Object.fromEntries(tables.map((t) => [t, [] as string[]])) : undefined;
    void loadSqlLanguage(dialect, schema).then((language) => {
      if (!cancelled && view.current === v) {
        v.dispatch({ effects: lang.current.reconfigure(language) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dialect, tableKey]);
  function replace(sql: string) {
    const v = view.current;
    if (v) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: sql } });
      v.focus();
    }
    setList(undefined);
  }
  async function formatSql() {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    try {
      const { format } = await import("sql-formatter");
      if (view.current === v && v.state.doc === doc)
        replace(
          format(doc.toString(), {
            language: engine === "PostgreSQL" ? "postgresql" : engine === "SQLite" ? "sqlite" : "mysql",
          }),
        );
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <>
      <div className="db-tools">
        <button className="pill primary" title="Ctrl+Enter" disabled={busy} onClick={run}>
          <Play size={14} />
          运行
        </button>
        <IconButton label="格式化 SQL" onClick={formatSql}>
          <AlignLeft size={15} />
        </IconButton>
        <IconButton
          label="执行历史"
          onClick={() => {
            isHistory(true);
            rename(undefined);
            setList(recent.get(identity) ?? []);
          }}
        >
          <History size={15} />
        </IconButton>
        <IconButton
          label="保存常用查询"
          onClick={() => {
            const sql = text();
            try {
              if (sql)
                localStorage.setItem(
                  key,
                  JSON.stringify([sql, ...saved().filter((s) => s !== sql)].slice(0, 50)),
                );
              isHistory(false);
              rename(undefined);
              setList(saved());
            } catch (e) {
              fail(String(e));
            }
          }}
        >
          <Star size={15} />
        </IconButton>
        <button
          className="pill"
          onClick={() => {
            isHistory(false);
            rename(undefined);
            setList(saved());
          }}
        >
          常用查询
        </button>
      </div>
      <div className="db-code" ref={root} />
      {list && (
        <Modal title={history ? "执行历史" : "常用查询"} dismiss={() => setList(undefined)}>
          <div className="dialog-content">
            {list.length
              ? list.map((item) => (
                  <div className="db-saved-row" key={item}>
                    {renaming === item ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          try {
                            storeTitle(item, title);
                          } catch (e) {
                            fail(String(e));
                          }
                        }}
                      >
                        <input
                          autoFocus
                          maxLength={80}
                          aria-label="查询名称"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                        />
                        <button className="icon" aria-label="保存名称">
                          <Check size={15} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button className="db-saved-item" onClick={() => replace(item)}>
                          {!history && <strong>{titles()[item]}</strong>}
                          <code>{item}</code>
                        </button>
                        {!history && (
                          <IconButton
                            label="重命名查询"
                            onClick={() => {
                              rename(item);
                              setTitle(titles()[item] ?? "");
                            }}
                          >
                            <Pencil size={14} />
                          </IconButton>
                        )}
                      </>
                    )}
                    <IconButton label="删除记录" onClick={() => remove(item)}>
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                ))
              : "暂无记录"}
          </div>
        </Modal>
      )}
    </>
  );
}
