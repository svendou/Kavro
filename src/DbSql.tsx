import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import type { CompletionContext } from "@codemirror/autocomplete";
import { Compartment, EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { editorTheme, loadSqlLanguage } from "./codeEditor";
import { ActionMenu, IconButton, Modal } from "./ui";
import {
  Pencil,
  Trash2,
  Check,
  History,
  Star,
  AlignLeft,
  Play,
  Save,
  Sparkles,
  FileSearch,
  TextSelect,
  Square,
  CaseUpper,
  CaseLower,
  Bot,
} from "lucide-react";
import { driver } from "./dbProfiles";
import { query, scope, type Target } from "./dbClient";
import { extractSqlParams, substituteSqlParams, transformSqlCase } from "./dbExtraUtils";
import {
  deleteSavedQuery,
  listSavedQueries,
  renameSavedQuery,
  saveQuery,
  type SavedQuery,
} from "./savedQueries";

const AiModal = lazy(() => import("./DbAiModal").then((m) => ({ default: m.DbAiModal })));

type HistoryEntry = { sql: string; time: string };
const recent = new Map<string, HistoryEntry[]>();
const DRAFT_PREFIX = "kavro-sql-draft-v1:";
const EDITOR_HEIGHT_KEY = "kavro-sql-editor-height-v1";
const CUSTOM_SNIPPETS_KEY = "kavro-sql-snippets-v1";
const schemaCache = new Map<string, Record<string, string[]>>();

function loadCustomSnippets(): { id: string; label: string; sql: string }[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_SNIPPETS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

const SQL_SNIPPETS: { label: string; sql: string }[] = [
  { label: "分页查询", sql: "SELECT *\nFROM table_name\nORDER BY id DESC\nLIMIT 100 OFFSET 0;" },
  {
    label: "分组统计 Top 20",
    sql: "SELECT column_name, COUNT(*) AS total\nFROM table_name\nGROUP BY column_name\nORDER BY total DESC\nLIMIT 20;",
  },
  {
    label: "查看各表占用空间 (MySQL)",
    sql: "SELECT table_name, table_rows, ROUND((data_length + index_length) / 1024 / 1024, 2) AS size_mb\nFROM information_schema.tables\nWHERE table_schema = DATABASE()\nORDER BY size_mb DESC;",
  },
  { label: "查看当前连接进程 (MySQL)", sql: "SHOW FULL PROCESSLIST;" },
  {
    label: "建表模板",
    sql: "CREATE TABLE new_table (\n  id BIGINT PRIMARY KEY AUTO_INCREMENT,\n  name VARCHAR(128) NOT NULL DEFAULT '',\n  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP\n);",
  },
];

function extractAliases(doc: string): Record<string, string> {
  const map: Record<string, string> = {};
  const rx = /\b(?:from|join)\s+[`"\[]?([a-zA-Z0-9_]+)[`"\]]?(?:\s+(?:as\s+)?([a-zA-Z0-9_]+))?/gi;
  const skip = new Set(["where", "on", "set", "left", "right", "inner", "outer", "cross", "join", "group", "order", "limit", "union", "having", "values"]);
  let m: RegExpExecArray | null;
  while ((m = rx.exec(doc))) {
    const tbl = m[1];
    const alias = m[2];
    if (alias && !skip.has(alias.toLowerCase())) {
      map[alias.toLowerCase()] = tbl;
    }
  }
  return map;
}

function toggleLineComment(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const fromLine = state.doc.lineAt(sel.from);
  const toLine = state.doc.lineAt(sel.to);
  const lines: { from: number; text: string }[] = [];
  for (let n = fromLine.number; n <= toLine.number; n++) {
    const line = state.doc.line(n);
    lines.push({ from: line.from, text: line.text });
  }
  const allCommented = lines.every((l) => /^\s*--/.test(l.text));
  const changes = lines.map((l) => {
    if (allCommented) {
      const m = l.text.match(/^(\s*)--\s?/);
      return m ? { from: l.from + m[1].length, to: l.from + m[0].length, insert: "" } : { from: l.from, insert: "" };
    }
    return { from: l.from, insert: "-- " };
  });
  view.dispatch({ changes });
  return true;
}

export function DbSql({
  p,
  tables,
  queryId,
  queryName,
  seed,
  execute,
  onSaved,
  onCancel,
  onOpenTable,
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
  onCancel?: () => void;
  onOpenTable?: (tableName: string, design?: boolean) => void;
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
    [savedHint, setSavedHint] = useState(false),
    [hasSelection, setHasSelection] = useState(false),
    [manualTx, setManualTx] = useState(false),
    [elapsedSec, setElapsedSec] = useState(0),
    [paramPrompt, setParamPrompt] = useState<{ sql: string; names: string[]; values: Record<string, string> }>(),
    [historySearch, setHistorySearch] = useState(""),
    [aiOpen, setAiOpen] = useState(false),
    [customSnippets, setCustomSnippets] = useState(loadCustomSnippets),
    [snippetMgrOpen, setSnippetMgrOpen] = useState(false),
    [newSnippetLabel, setNewSnippetLabel] = useState(""),
    [newSnippetSql, setNewSnippetSql] = useState(""),
    [editorHeight] = useState<number | undefined>(() => {
      const n = Number(localStorage.getItem(EDITOR_HEIGHT_KEY));
      return Number.isFinite(n) && n >= 100 && n <= 600 ? n : undefined;
    }),
    [snippetMenu, setSnippetMenu] = useState<{ x: number; y: number }>(),
    [colSchema, setColSchema] = useState<Record<string, string[]> | undefined>(() => schemaCache.get(scope(p)));
  const [savedList, setSavedList] = useState<SavedQuery[]>();
  const [historyList, setHistoryList] = useState<HistoryEntry[]>();
  const identity = scope(p);

  useEffect(() => {
    if (!busy) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => setElapsedSec((Date.now() - start) / 1000), 100);
    return () => window.clearInterval(timer);
  }, [busy]);

  function fullText() {
    return view.current?.state.doc.toString() ?? "";
  }
  function selectedText() {
    const state = view.current?.state;
    if (!state) return "";
    const { from, to } = state.selection.main;
    return from < to ? state.sliceDoc(from, to).trim() : "";
  }
  function statementAtCursor(): string {
    const state = view.current?.state;
    if (!state) return "";
    const doc = state.doc.toString();
    const pos = state.selection.main.head;
    let start = 0;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < doc.length; i++) {
      const ch = doc[i];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (ch === ";" && !inSingle && !inDouble) {
        if (pos <= i) return doc.slice(start, i).trim();
        start = i + 1;
      }
    }
    return doc.slice(start).trim();
  }
  function selectedOrFullText() {
    return (selectedText() || fullText()).trim();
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
  function commitRunSql(sql: string) {
    if (!busy && sql) {
      const entry: HistoryEntry = { sql, time: new Date().toLocaleTimeString() };
      recent.set(
        identity,
        [entry, ...(recent.get(identity) ?? []).filter((item) => item.sql !== sql)].slice(0, 80),
      );
      execute(sql);
    }
  }
  function runSql(sql: string) {
    if (busy || !sql) return;
    const params = extractSqlParams(sql);
    if (params.length) {
      setParamPrompt({
        sql,
        names: params,
        values: Object.fromEntries(params.map((n) => [n, ""])),
      });
      return;
    }
    commitRunSql(sql);
  }
  function applyCase(mode: "upper" | "lower") {
    const v = view.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    const hasSel = from < to;
    const src = hasSel ? v.state.sliceDoc(from, to) : v.state.doc.toString();
    const next = transformSqlCase(src, mode);
    v.dispatch({ changes: { from: hasSel ? from : 0, to: hasSel ? to : v.state.doc.length, insert: next } });
    v.focus();
  }
  function run() {
    runSql(selectedOrFullText());
  }
  function runSelected() {
    const sel = selectedText();
    if (sel) runSql(sel);
  }
  function runExplain() {
    const sql = selectedOrFullText().replace(/;+\s*$/, "");
    if (!sql) return;
    const prefix = engine === "SQLite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
    runSql(prefix + sql);
  }
  function insertSnippet(snippet: string) {
    const v = view.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    v.dispatch({ changes: { from, to, insert: snippet } });
    v.focus();
  }

  const currentRun = useRef(run);
  currentRun.current = run;
  const currentSave = useRef(triggerSave);
  currentSave.current = triggerSave;

  const engine = driver(p.engine);
  const dialect = engine === "PostgreSQL" ? "postgresql" : engine === "SQLite" ? "sqlite" : "mysql";

  // Lazily fetch column names for the current database once so table.column autocomplete works out of the box
  useEffect(() => {
    const cached = schemaCache.get(identity);
    if (cached) {
      setColSchema(cached);
      return;
    }
    if (engine === "SQLite" || (!p.database && !p.schema)) return;
    let alive = true;
    const dbEsc = (p.database || "").replaceAll("'", "''");
    const schemaEsc = (p.schema || "public").replaceAll("'", "''");
    const sql =
      engine === "PostgreSQL"
        ? `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = '${schemaEsc}' ORDER BY table_name, ordinal_position`
        : `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${dbEsc}' ORDER BY TABLE_NAME, ORDINAL_POSITION`;
    void query(p, sql, 0, 5000, false)
      .then((res) => {
        if (!alive) return;
        const map: Record<string, string[]> = {};
        for (const row of res.rows) {
          const tbl = row[0];
          const col = row[1];
          if (!tbl || !col) continue;
          (map[tbl] ??= []).push(col);
        }
        if (Object.keys(map).length) {
          schemaCache.set(identity, map);
          setColSchema(map);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [identity, engine, p.database, p.schema]);

  const mergedSchema = (() => {
    const base: Record<string, string[]> = {};
    for (const t of tables ?? []) base[t] = [];
    if (colSchema) {
      for (const [t, cols] of Object.entries(colSchema)) base[t] = cols;
    }
    return Object.keys(base).length ? base : undefined;
  })();
  const schemaSig = mergedSchema
    ? Object.entries(mergedSchema)
        .map(([k, v]) => k + ":" + v.length)
        .join("\0")
    : "";
  const schemaRef = useRef(mergedSchema);
  schemaRef.current = mergedSchema;
  const openTableRef = useRef(onOpenTable);
  openTableRef.current = onOpenTable;

  useEffect(() => {
    let cancelled = false;
    const draft = !queryId && !seed ? (localStorage.getItem(DRAFT_PREFIX + identity) ?? "") : "";
    const initial = view.current?.state.doc.toString() ?? seed ?? draft;
    const snapshot = schemaRef.current;
    const initialSig = schemaSig;
    void loadSqlLanguage(dialect, snapshot).then((language) => {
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
            {
              key: "Mod-/",
              run: toggleLineComment,
            },
          ]),
          EditorView.domEventHandlers({
            mousedown: (event, editorView) => {
              if (!(event.ctrlKey || event.metaKey) || event.button !== 0 || !openTableRef.current) return false;
              const pos = editorView.posAtCoords({ x: event.clientX, y: event.clientY });
              if (pos == null) return false;
              const line = editorView.state.doc.lineAt(pos);
              const rel = pos - line.from;
              const text = line.text;
              let start = rel;
              let end = rel;
              while (start > 0 && /[A-Za-z0-9_`]/.test(text[start - 1])) start--;
              while (end < text.length && /[A-Za-z0-9_`]/.test(text[end])) end++;
              const raw = text.slice(start, end).replace(/`/g, "").trim();
              if (!raw) return false;
              const known = Object.keys(schemaRef.current ?? {});
              const matched = known.find((t) => t.toLowerCase() === raw.toLowerCase());
              if (!matched) return false;
              event.preventDefault();
              openTableRef.current(matched, event.shiftKey);
              return true;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (u.selectionSet) {
              const sel = u.state.selection.main;
              setHasSelection(sel.from < sel.to);
            }
            if (u.docChanged && !queryId) {
              try {
                const content = u.state.doc.toString();
                if (content.trim()) localStorage.setItem(DRAFT_PREFIX + identity, content);
                else localStorage.removeItem(DRAFT_PREFIX + identity);
              } catch (err) {
                console.warn("保存 SQL 草稿失败:", err);
              }
            }
          }),
          basicSetup,
          EditorState.languageData.of(() => [
            {
              autocomplete: (ctx: CompletionContext) => {
                const match = ctx.matchBefore(/[a-zA-Z0-9_]+\.[a-zA-Z0-9_]*/);
                if (!match) return null;
                const dot = match.text.indexOf(".");
                const prefix = match.text.slice(0, dot).toLowerCase();
                const schema = schemaRef.current;
                if (!schema) return null;
                const aliases = extractAliases(ctx.state.doc.toString());
                const targetTable =
                  aliases[prefix] ??
                  Object.keys(schema).find((t) => t.toLowerCase() === prefix);
                if (!targetTable) return null;
                const cols =
                  schema[targetTable] ??
                  schema[Object.keys(schema).find((t) => t.toLowerCase() === targetTable.toLowerCase()) ?? ""];
                if (!cols?.length) return null;
                return {
                  from: match.from + dot + 1,
                  options: cols.map((c) => ({ label: c, type: "property", detail: targetTable })),
                };
              },
            },
          ]),
          lang.current.of(language),
          EditorView.contentAttributes.of({ "aria-label": "SQL 编辑器" }),
          editorTheme(),
        ],
      });
      view.current = created;
      if (schemaRef.current && initialSig !== schemaSig) {
        void loadSqlLanguage(dialect, schemaRef.current).then((nextLang) => {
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
    void loadSqlLanguage(dialect, schemaRef.current).then((language) => {
      if (!cancelled && view.current === v) {
        v.dispatch({ effects: lang.current.reconfigure(language) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dialect, schemaSig]);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const h = Math.round(entries[0]?.contentRect.height ?? 0);
      if (h >= 100 && h <= 600) {
        try {
          localStorage.setItem(EDITOR_HEIGHT_KEY, String(h));
        } catch (err) {
          console.warn("保存 SQL 编辑器高度失败:", err);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function saveCustomSnippets(next: { id: string; label: string; sql: string }[]) {
    setCustomSnippets(next);
    try {
      localStorage.setItem(CUSTOM_SNIPPETS_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn("保存自定义 SQL 片段失败:", err);
    }
  }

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
    const { from, to } = v.state.selection.main;
    const hasSel = from < to;
    const targetText = hasSel ? v.state.sliceDoc(from, to) : doc.toString();
    try {
      const { format } = await import("sql-formatter");
      if (view.current === v && v.state.doc === doc) {
        const formatted = format(targetText, {
          language: engine === "PostgreSQL" ? "postgresql" : engine === "SQLite" ? "sqlite" : "mysql",
        });
        if (hasSel) {
          v.dispatch({ changes: { from, to, insert: formatted } });
          v.focus();
        } else replace(formatted);
      }
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <>
      <div className="db-tools">
        <button className="pill primary" title="Ctrl+Enter" disabled={busy} onClick={run}>
          <Play size={14} />
          {busy ? `运行中 ${elapsedSec.toFixed(1)}s` : "运行"}
        </button>
        {busy && onCancel && (
          <button className="pill danger" title="停止等待当前查询" onClick={onCancel}>
            <Square size={12} /> 停止
          </button>
        )}
        <button
          className="pill"
          title="仅运行当前选中的 SQL 文本"
          disabled={busy || !hasSelection}
          onClick={runSelected}
        >
          <TextSelect size={14} />
          运行选中
        </button>
        <button
          className="pill"
          title="无需选中，直接运行光标所在的一条 SQL 语句"
          disabled={busy}
          onClick={() => {
            const stmt = statementAtCursor();
            if (stmt) runSql(stmt);
          }}
        >
          运行当前
        </button>
        <button className="pill" title="EXPLAIN 查看执行计划" disabled={busy} onClick={runExplain}>
          <FileSearch size={14} />
          EXPLAIN
        </button>
        <button
          className={"pill" + (manualTx ? " primary" : "")}
          title="切换手动事务控制 (BEGIN / COMMIT / ROLLBACK)"
          onClick={() => setManualTx((v) => !v)}
        >
          {manualTx ? "事务: 手动" : "事务: 自动"}
        </button>
        {manualTx && (
          <>
            <button className="pill" disabled={busy} onClick={() => runSql("BEGIN")}>
              BEGIN
            </button>
            <button className="pill primary" disabled={busy} onClick={() => runSql("COMMIT")}>
              COMMIT
            </button>
            <button className="pill danger" disabled={busy} onClick={() => runSql("ROLLBACK")}>
              ROLLBACK
            </button>
          </>
        )}
        <button className="pill" title="Ctrl+S" disabled={busy} onClick={triggerSave}>
          <Save size={14} />
          {savedHint ? "已保存" : "保存"}
        </button>
        <button className="pill" title="AI 生成 / 优化 / 修复 SQL" onClick={() => setAiOpen(true)}>
          <Bot size={14} />
          AI 助手
        </button>
        <button
          className="pill"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setSnippetMenu({ x: r.left, y: r.bottom });
          }}
        >
          <Sparkles size={14} />
          片段 ▾
        </button>
        <ActionMenu
          label="SQL 常用片段"
          contextOnly
          context={snippetMenu}
          onDismiss={() => setSnippetMenu(undefined)}
          items={[
            ...SQL_SNIPPETS.map((s) => ({
              label: s.label,
              action: () => insertSnippet(s.sql),
            })),
            ...customSnippets.map((s, idx) => ({
              label: "★ " + s.label,
              separated: idx === 0,
              action: () => insertSnippet(s.sql),
            })),
            {
              label: "管理自定义片段…",
              separated: true,
              action: () => setSnippetMgrOpen(true),
            },
          ]}
        />
        <IconButton label="格式化 SQL (支持选中)" onClick={formatSql}>
          <AlignLeft size={15} />
        </IconButton>
        <IconButton label="SQL 关键字转大写" onClick={() => applyCase("upper")}>
          <CaseUpper size={15} />
        </IconButton>
        <IconButton label="SQL 关键字转小写" onClick={() => applyCase("lower")}>
          <CaseLower size={15} />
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
                const created = saveQuery(identity, {
                  id: queryId,
                  name: queryName && queryName !== "查询" ? queryName : undefined,
                  sql,
                });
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
      <div className="db-code" ref={root} style={editorHeight ? { height: editorHeight } : undefined} />
      {snippetMgrOpen && (
        <Modal title="管理自定义 SQL 片段" dismiss={() => setSnippetMgrOpen(false)}>
          <div className="dialog-content">
            <label className="field">
              <span>片段名称</span>
              <input
                value={newSnippetLabel}
                onChange={(e) => setNewSnippetLabel(e.target.value)}
                placeholder="例如：近 7 天活跃用户"
              />
            </label>
            <label className="field">
              <span>SQL 内容</span>
              <textarea
                rows={4}
                className="mono"
                value={newSnippetSql}
                onChange={(e) => setNewSnippetSql(e.target.value)}
                placeholder="SELECT ..."
              />
            </label>
            <div>
              <button
                type="button"
                className="pill primary"
                disabled={!newSnippetLabel.trim() || !newSnippetSql.trim()}
                onClick={() => {
                  saveCustomSnippets([
                    { id: crypto.randomUUID(), label: newSnippetLabel.trim(), sql: newSnippetSql },
                    ...customSnippets,
                  ]);
                  setNewSnippetLabel("");
                  setNewSnippetSql("");
                }}
              >
                添加片段
              </button>
            </div>
            {customSnippets.map((s) => (
              <div key={s.id} className="db-saved-row">
                <button
                  className="db-saved-item"
                  onClick={() => {
                    insertSnippet(s.sql);
                    setSnippetMgrOpen(false);
                  }}
                >
                  <strong>{s.label}</strong>
                  <code>{s.sql}</code>
                </button>
                <IconButton
                  label="删除片段"
                  onClick={() => saveCustomSnippets(customSnippets.filter((x) => x.id !== s.id))}
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>
            ))}
          </div>
          <footer className="dialog-actions">
            <button type="button" className="pill primary" onClick={() => setSnippetMgrOpen(false)}>
              完成
            </button>
          </footer>
        </Modal>
      )}
      {aiOpen && (
        <Suspense>
          <AiModal
            engine={p.engine}
            schema={mergedSchema}
            currentSql={fullText()}
            onInsert={(sql) => replace(sql)}
            dismiss={() => setAiOpen(false)}
          />
        </Suspense>
      )}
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
      {paramPrompt && (
        <Modal title="输入 SQL 参数值" dismiss={() => setParamPrompt(undefined)}>
          <form
            className="dialog-content"
            onSubmit={(e) => {
              e.preventDefault();
              const resolved = substituteSqlParams(paramPrompt.sql, paramPrompt.values);
              setParamPrompt(undefined);
              commitRunSql(resolved);
            }}
          >
            {paramPrompt.names.map((paramName, idx) => (
              <label key={paramName} className="field">
                <span>{paramName}</span>
                <input
                  autoFocus={idx === 0}
                  value={paramPrompt.values[paramName] ?? ""}
                  onChange={(e) =>
                    setParamPrompt((old) =>
                      old ? { ...old, values: { ...old.values, [paramName]: e.target.value } } : old,
                    )
                  }
                  placeholder={`输入 :${paramName} 的值`}
                />
              </label>
            ))}
            <footer className="dialog-actions">
              <button type="button" className="pill" onClick={() => setParamPrompt(undefined)}>
                取消
              </button>
              <button type="submit" className="pill primary">
                执行
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {history && historyList && (
        <Modal title="执行历史" dismiss={() => setHistoryList(undefined)}>
          <div className="dialog-content">
            <input
              type="search"
              className="db-history-search"
              placeholder="搜索历史 SQL…"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
            />
            {historyList.filter((item) =>
              item.sql.toLowerCase().includes(historySearch.trim().toLowerCase()),
            ).length
              ? historyList
                  .filter((item) => item.sql.toLowerCase().includes(historySearch.trim().toLowerCase()))
                  .map((item) => (
                    <div className="db-saved-row" key={item.sql + item.time}>
                      <button className="db-saved-item" onClick={() => replace(item.sql)}>
                        <small className="muted">{item.time}</small>
                        <code>{item.sql}</code>
                      </button>
                      <IconButton
                        label="收藏到已保存查询"
                        onClick={() => {
                          const saved = saveQuery(identity, { sql: item.sql });
                          onSaved?.(saved);
                        }}
                      >
                        <Star size={14} />
                      </IconButton>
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
