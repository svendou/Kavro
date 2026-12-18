import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { keymap } from "@codemirror/view";
import { editorTheme, loadSqlLanguage } from "./codeEditor";
import { IconButton, Modal } from "./ui";
import { History, Star, AlignLeft, Play } from "lucide-react";
import { driver } from "./dbProfiles";
import { scope, type Target } from "./dbClient";

const recent = new Map<string, string[]>();
export function DbSql({
  p,
  seed,
  execute,
  busy,
  write,
  fail,
}: {
  p: Target;
  seed?: string;
  execute: (sql: string) => void;
  busy: boolean;
  write: boolean;
  fail: (e: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null);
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
  useEffect(() => {
    let cancelled = false;
    const initial = view.current?.state.doc.toString() ?? seed ?? "";
    void loadSqlLanguage(
      engine === "PostgreSQL" ? "postgresql" : engine === "SQLite" ? "sqlite" : "mysql",
    ).then((language) => {
      if (cancelled) return;
      view.current = new EditorView({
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
          language,
          EditorView.contentAttributes.of({ "aria-label": "SQL 编辑器" }),
          editorTheme(false),
        ],
      });
    });
    return () => {
      cancelled = true;
      view.current?.destroy();
    };
  }, [engine]);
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
          {write ? "执行写入" : "运行"}
        </button>
        <IconButton label="格式化 SQL" onClick={formatSql}>
          <AlignLeft size={15} />
        </IconButton>
        <IconButton label="执行历史" onClick={() => setList(recent.get(identity) ?? [])}>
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
              setList(saved());
            } catch (e) {
              fail(String(e));
            }
          }}
        >
          <Star size={15} />
        </IconButton>
        <button className="pill" onClick={() => setList(saved())}>
          常用查询
        </button>
      </div>
      <div className="db-code" ref={root} />
      {list && (
        <Modal title="查询记录" dismiss={() => setList(undefined)}>
          <div className="dialog-content">
            {list.length
              ? list.map((item) => (
                  <button className="pill" key={item} onClick={() => replace(item)}>
                    {item}
                  </button>
                ))
              : "暂无记录"}
          </div>
        </Modal>
      )}
    </>
  );
}
