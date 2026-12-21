import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Compartment } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { editorTheme, loadSqlLanguage } from "./codeEditor";
import { IconButton, Modal } from "./ui";
import { Pencil, Trash2, Check, History, Star, AlignLeft, Play, Save } from "lucide-react";
import { driver } from "./dbProfiles";
import { scope, type Target } from "./dbClient";
import {
  deleteSavedQuery,
  listSavedQueries,
  renameSavedQuery,
  saveQuery,
  type SavedQuery,
} from "./savedQueries";

const recent = new Map<string, string[]>();
export function DbSql({
  p,
  tables,
  queryId,
  queryName,
  seed,
  execute,
  onSaved,
  busy,
  fail,
}: {
  p: Target;
  tables?: string[];
  queryId?: string;
  queryName?: string;
  seed?: string;
  execute: (sql: string) => void;
  onSaved?: (saved: SavedQuery) => void;
  busy: boolean;
  fail: (e: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    lang = useRef(new Compartment());
  const [history, isHistory] = useState(false),
    [renaming, rename] = useState<string>(),
    [title, setTitle] = useState(""),
    [savingPrompt, setSavingPrompt] = useState(false),
    [saveName, setSaveName] = useState(""),
    [savedHint, setSavedHint] = useState(false);
  const [savedList, setSavedList] = useState<SavedQuery[]>();
  const [historyList, setHistoryList] = useState<string[]>();
  const identity = scope(p);

  function fullText() {
    return view.current?.state.doc.toString() ?? "";
  }
  function selectedOrFullText() {
    const state = view.current?.state;
    return state
      ? (state.sliceDoc(state.selection.main.from, state.selection.main.to) || state.doc.toString()).trim()
      : "";
  }
  function flashSaved() {
    setSavedHint(true);
    window.setTimeout(() => setSavedHint(false), 1600);
  }
  function triggerSave() {
    const sql = fullText().trim();
    if (!sql) return fail("SQL 内容为空，无法保存");
    fail("");
    if (queryId) {
      try {
        const updated = saveQuery(identity, { id: queryId, name: queryName, sql });
        onSaved?.(updated);
        flashSaved();
      } catch (e) {
        fail(String(e));
      }
      return;
    }
    const existing = listSavedQueries(identity);
    setSaveName(queryName && queryName !== "查询" ? queryName : `查询 ${existing.length + 1}`);
    setSavingPrompt(true);
  }
  function confirmSave(name: string) {
    const sql = fullText().trim();
    if (!sql) return;
    try {
      const created = saveQuery(identity, { id: queryId, name: name.trim() || undefined, sql });
      onSaved?.(created);
      setSavingPrompt(false);
      flashSaved();
    } catch (e) {
      fail(String(e));
    }
  }
  function run() {
    const sql = selectedOrFullText();
    if (!busy && sql) {
      recent.set(
        identity,
        [sql, ...(recent.get(identity) ?? []).filter((item) => item !== sql)].slice(0, 50),
      );
      execute(sql);
    }
  }
  const currentRun = useRef(run);
  currentRun.current = run;
  const currentSave = useRef(triggerSave);
  currentSave.current = triggerSave;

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
                currentRun.current();
                return true;
              },
            },
            {
              key: "Mod-s",
              run: () => {
                currentSave.current();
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
    setSavedList(undefined);
    setHistoryList(undefined);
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
        <button className="pill" title="Ctrl+S" disabled={busy} onClick={triggerSave}>
          <Save size={14} />
          {savedHint ? "已保存" : "保存"}
        </button>
        <IconButton label="格式化 SQL" onClick={formatSql}>
          <AlignLeft size={15} />
        </IconButton>
        <IconButton
          label="执行历史"
          onClick={() => {
            isHistory(true);
            rename(undefined);
            setSavedList(undefined);
            setHistoryList(recent.get(identity) ?? []);
          }}
        >
          <History size={15} />
        </IconButton>
        <IconButton
          label="保存常用查询"
          onClick={() => {
            const sql = selectedOrFullText();
            try {
              if (sql) {
                const created = saveQuery(identity, { id: queryId, name: queryName && queryName !== "查询" ? queryName : undefined, sql });
                onSaved?.(created);
              }
              isHistory(false);
              rename(undefined);
              setHistoryList(undefined);
              setSavedList(listSavedQueries(identity));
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
            setHistoryList(undefined);
            setSavedList(listSavedQueries(identity));
          }}
        >
          已保存查询
        </button>
      </div>
      <div className="db-code" ref={root} />
      {savingPrompt && (
        <Modal title="保存查询" dismiss={() => setSavingPrompt(false)}>
          <form
            className="dialog-content"
            onSubmit={(e) => {
              e.preventDefault();
              confirmSave(saveName);
            }}
          >
            <label className="field">
              <span>查询名称</span>
              <input
                autoFocus
                maxLength={80}
                aria-label="查询名称"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="例如：统计活跃用户"
              />
            </label>
            <footer className="dialog-actions">
              <button type="button" className="pill" onClick={() => setSavingPrompt(false)}>
                取消
              </button>
              <button type="submit" className="pill primary">
                保存
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {history && historyList && (
        <Modal title="执行历史" dismiss={() => setHistoryList(undefined)}>
          <div className="dialog-content">
            {historyList.length
              ? historyList.map((item) => (
                  <div className="db-saved-row" key={item}>
                    <button className="db-saved-item" onClick={() => replace(item)}>
                      <code>{item}</code>
                    </button>
                    <IconButton
                      label="删除记录"
                      onClick={() => {
                        const next = historyList.filter((v) => v !== item);
                        recent.set(identity, next);
                        setHistoryList(next);
                      }}
                    >
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                ))
              : "暂无记录"}
          </div>
        </Modal>
      )}
      {!history && savedList && (
        <Modal title="已保存查询" dismiss={() => setSavedList(undefined)}>
          <div className="dialog-content">
            {savedList.length
              ? savedList.map((item) => (
                  <div className="db-saved-row" key={item.id}>
                    {renaming === item.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          try {
                            const updated = renameSavedQuery(identity, item.id, title);
                            if (updated && updated.id === queryId) onSaved?.(updated);
                            rename(undefined);
                            setSavedList(listSavedQueries(identity));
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
                        <button
                          className="db-saved-item"
                          onClick={() => {
                            replace(item.sql);
                            onSaved?.(item);
                          }}
                        >
                          <strong>{item.name}</strong>
                          <code>{item.sql}</code>
                        </button>
                        <IconButton
                          label="重命名查询"
                          onClick={() => {
                            rename(item.id);
                            setTitle(item.name);
                          }}
                        >
                          <Pencil size={14} />
                        </IconButton>
                      </>
                    )}
                    <IconButton
                      label="删除记录"
                      onClick={() => {
                        deleteSavedQuery(identity, item.id);
                        setSavedList(listSavedQueries(identity));
                      }}
                    >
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
