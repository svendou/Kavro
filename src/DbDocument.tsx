import { lazy, Suspense, useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  TableProperties,
  Filter,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { previewOnly } from "./DatabaseConnect";
import { type Target, query, structure, type Structure, type Page, scope, ident, quoteIdent } from "./dbClient";
import { download, inserts } from "./dbDump";
import { ActionMenu } from "./ui";
import { request } from "./data";
import { wire } from "./dbClient";
import { targetLabel, shortTargetLabel } from "./dbClient";
import { DbGrid } from "./DbGrid";
import { DbDesign } from "./DbDesign";
import { DbObjects } from "./DbObjects";
import { driver } from "./dbProfiles";
import { atomic, statements, sqlAction } from "./sqlBatch";
import { resultCsv } from "./resultCsv";
const Sql = lazy(() => import("./DbSql").then((m) => ({ default: m.DbSql })));
type Kind = "query" | "design" | "table" | "view";
type Result = { page: Page; offset: number; sql: string; write: boolean };
type Props = {
  tab: { p: Target; kind: Kind; name: string; seed?: string };
  targets: Target[];
  tables?: string[];
  open: (p: Target, kind: Kind, name: string, seed?: string) => void;
  refresh: () => Promise<unknown>;
  dirty: (changed: boolean) => void;
  retarget: (p: Target) => void;
};
export function DbDocument({ tab, targets, tables, open, dirty, refresh, retarget }: Props) {
  const { p, kind, name } = tab;
  const preview = previewOnly(p.engine),
    editor = kind === "query",
    design = kind === "design";
  const [exports, setExports] = useState<{ x: number; y: number }>();
  const [locked, lock] = useState(false),
    [busy, wait] = useState(false),
    [pending, confirm] = useState<string[]>();
  const [schema, setSchema] = useState<Structure>();
  const [results, setResults] = useState<Result[]>([]),
    [index, choose] = useState(0);
  const [error, fail] = useState(""),
    [where, setWhere] = useState(""),
    [whereDraft, setWhereDraft] = useState(""),
    [filterOpen, setFilterOpen] = useState(false),
    [filterAdvanced, setFilterAdvanced] = useState(false),
    [filterField, setFilterField] = useState(""),
    [filterOperator, setFilterOperator] = useState("contains"),
    [filterValue, setFilterValue] = useState(""),
    [size, limit] = useState(100);
  const [changed, mark] = useState(false);
  const result = results[index],
    page = result?.page;
  const quoted = ident(p, name);
  const sql = "SELECT * FROM " + quoted;
  function tableSql(condition = where) {
    const text = condition.trim().replace(/^where\s+/i, "");
    if (!text) return sql;
    if (/[;\0]/.test(text)) throw Error("WHERE 条件不能包含分号或空字符");
    return sql + " WHERE " + text;
  }
  const baseTableSql = tableSql();
  const engines = targets.filter((v) => !previewOnly(v.engine));
  const filterFields = page?.columns ?? schema?.fields.columns ?? [];
  function filterCondition() {
    if (!filterField) throw Error("请选择筛选字段");
    const field = quoteIdent(p, filterField);
    const value = filterValue.replaceAll("'", "''");
    if (filterOperator === "empty") return "(" + field + " IS NULL OR " + field + " = '')";
    if (!value) throw Error("请输入筛选值");
    if (filterOperator === "contains") return field + " LIKE '%" + value + "%'";
    if (filterOperator === "equals") return field + " = '" + value + "'";
    if (filterOperator === "not_equals") return field + " <> '" + value + "'";
    if (filterOperator === "greater") return field + " > '" + value + "'";
    return field + " < '" + value + "'";
  }
  function applyWhereDraft() {
    const condition = whereDraft.trim().replace(/^where\s+/i, "");
    if (!condition) throw Error("请输入 WHERE 条件");
    setWhere(condition);
    void load([tableSql(condition)], 0);
  }
  function applyFilter() {
    try {
      if (filterAdvanced) return void applyWhereDraft();
      const condition = filterCondition();
      setWhere(condition);
      void load([tableSql(condition)], 0);
    } catch (e) {
      fail(String(e));
    }
  }
  function clearFilter() {
    setWhere("");
    setWhereDraft("");
    setFilterValue("");
    void load([sql], 0);
  }
  async function load(items: string[], offset = 0, count = size, writing = false) {
    if (busy) return;
    let completed = 0;
    wait(true);
    fail("");
    try {
      let metadata = schema;
      if (design && !schema) {
        try {
          metadata = await structure(p, name);
          setSchema(metadata);
        } catch (e) {
          if (design) throw e;
          fail("结构读取失败 · " + String(e));
        }
      }
      if (design) return;
      const next: Result[] = [];
      if (writing && atomic(items)) {
        const pages = await request<Page[]>("database_batch", { profile: wire(p), path: p.path, items });
        setResults(pages.map((page, i) => ({ page, offset: 0, sql: items[i], write: true })));
        choose(0);
        return;
      }
      for (const statement of items) {
        const mutate = writing && sqlAction(statement).write;
        const page = await query(p, statement, offset, count, mutate, preview ? name : undefined);
        if (kind === "table" && !page.columns.length && metadata)
          page.columns = metadata.fields.rows.map((r) => r[p.engine === "SQLite" ? 1 : 0]!);
        next.push({ page, sql: statement, offset, write: mutate });
        completed++;
        if (items.length > 1) {
          choose(0);
          setResults([...next]);
        }
      }
      if (
        offset ||
        (items.length === 1 && editor && result?.sql === items[0] && results.length > 1 && !writing)
      ) {
        setResults((old) => old.map((r, i) => (i === index ? next[0] : r)));
      } else {
        setResults(next);
        choose(0);
      }
      if (writing) {
        window.dispatchEvent(new CustomEvent("kavro-db-ddl", { detail: scope(p) }));
        await refresh();
      }
    } catch (e) {
      fail(
        (items.length > 1 ? "已执行 " + completed + " / " + items.length + " 条，已提交的更改仍生效。" : "") +
          String(e),
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!editor && !(kind === "view" && driver(p.engine) === "Redis")) void load([sql]);
  }, []);
  useEffect(() => {
    if (kind !== "table" || preview || schema) return;
    let alive = true;
    void structure(p, name, false, false)
      .then((metadata) => {
        if (alive) setSchema(metadata);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [kind, preview, p.id, p.database, p.schema, name, schema]);
  useEffect(() => {
    if (!design) return;
    let alive = true;
    function reload(e: Event) {
      if ((e as CustomEvent).detail !== scope(p)) return;
      void structure(p, name, false, false)
        .then((s) => {
          if (alive) setSchema(s);
        })
        .catch((e) => {
          if (alive) fail(String(e));
        });
    }
    window.addEventListener("kavro-db-ddl", reload);
    return () => {
      alive = false;
      window.removeEventListener("kavro-db-ddl", reload);
    };
  }, [design, p, name]);
  function run(source: string) {
    try {
      const items = statements(source, driver(p.engine));
      if (!items.length) return;
      if (items.some((item) => sqlAction(item).write)) {
        if (locked) return fail("当前查询已锁定为只读");
        fail("");
        confirm(items);
      } else void load(items);
    } catch (e) {
      fail(String(e));
    }
  }
  function exportAs(format: "csv" | "json" | "sql") {
    if (!shown) return;
    try {
      const text =
        format === "csv"
          ? resultCsv(shown)
          : format === "json"
            ? JSON.stringify({ columns: shown.columns, rows: shown.rows }, null, 2)
            : inserts(
                p,
                name,
                shown,
                schema?.fields.rows
                  .filter((r) =>
                    driver(p.engine) === "PostgreSQL"
                      ? r[7]
                      : /VIRTUAL GENERATED|STORED GENERATED/i.test(r[6] ?? ""),
                  )
                  .map((r) => r[0]!),
              );
      download(text, name + "." + format);
    } catch (e) {
      fail(String(e));
    }
  }
  const shown = page;
  return (
    <>
      {(editor || design || !page || preview) && (
        <div className="db-tools">
          {editor ? (
            <>
              <SelectField
                label="目标数据库"
                disabled={busy}
                value={scope(p)}
                options={engines.map((v) => ({ value: scope(v), label: shortTargetLabel(v) }))}
                change={(id) => {
                  retarget(engines.find((v) => scope(v) === id)!);
                  setResults([]);
                  choose(0);
                  lock(false);
                }}
              />
              <label className="checkbox">
                <input type="checkbox" checked={locked} onChange={(e) => lock(e.target.checked)} />
                只读锁定
              </label>
            </>
          ) : (
            <>
              <strong>
                {targetLabel(p)} / {name}
              </strong>
              {!design && (
                <IconButton
                  label="刷新"
                  disabled={busy || changed}
                  onClick={() => void load([result?.sql ?? sql], result?.offset)}
                >
                  <RefreshCw size={15} />
                </IconButton>
              )}
              {!preview && kind === "table" && (
                  <IconButton label="设计表" onClick={() => open(p, "design", name)}>
                    <TableProperties size={15} />
                </IconButton>
              )}
              {design && (
                <button className="pill" onClick={() => open(p, "table", name)}>
                  数据
                </button>
              )}
            </>
          )}
          {busy && <span role="status">处理中…</span>}
        </div>
      )}
      {editor && (
        <Suspense>
          <Sql p={p} tables={tables} seed={tab.seed} execute={run} busy={busy} fail={fail} />
        </Suspense>
      )}
      {["Redis", "MongoDB"].includes(driver(p.engine)) && (
        <DbObjects
          p={p}
          name={name}
          page={page}
          fail={fail}
          refresh={refresh}
          show={(page) => {
            setResults([{ page, offset: 0, sql: "", write: false }]);
          }}
        />
      )}
      {error && (
        <output className="warning-box" role="alert">
          {error}
        </output>
      )}
      {design && schema && (
        <>
          <div className="db-tools">
            {["字段", "索引", "DDL"].map((label, i) => (
              <button key={label} className="pill" onClick={() => choose(i)}>
                {label}
              </button>
            ))}
            <DbDesign
              schema={schema}
              p={p}
              name={name}
              execute={async (ddl) => {
                const batch = statements(ddl, driver(p.engine));
                let done = 0;
                try {
                  for (const statement of batch) {
                    await query(p, statement, 0, 100, true);
                    done++;
                  }
                } catch (e) {
                  throw Error((done ? "已执行 " + done + " 条，部分变更已生效。" : "") + String(e));
                }
                try {
                  setSchema(await structure(p, name));
                  await refresh();
                } catch (e) {
                  fail("结构已变更，刷新失败 · " + String(e));
                }
              }}
            />
          </div>
          {index === 2 ? (
            <pre className="command-output">{schema.ddl}</pre>
          ) : (
            <DbGrid
              key={index}
              page={index ? schema.indexes : schema.fields}
              p={p}
              keys={[]}
              changed={() => {}}
              reload={() => {}}
              fail={fail}
            />
          )}
        </>
      )}
      {page && (
        <>
          <DbGrid
            tools={
              <>
                {!editor && !preview && (
                  <>
                    <IconButton
                      label="刷新"
                      disabled={busy || changed}
                      onClick={() => void load([result.sql], result.offset)}
                    >
                      <RefreshCw size={15} />
                    </IconButton>
                    {kind === "table" && (
                      <IconButton label="设计表" onClick={() => open(p, "design", name)}>
                        <TableProperties size={15} />
                      </IconButton>
                    )}
                  </>
                )}
                {results.length > 1 &&
                  results.map((_, i) => (
                    <button
                      key={i}
                      className={index === i ? "pill primary" : "pill"}
                      onClick={() => choose(i)}
                    >
                      结果 {i + 1}
                    </button>
                  ))}

                {kind === "table" && !preview && (
                  <button
                    type="button"
                    className={"pill db-filter-toggle" + (where ? " primary" : "")}
                    disabled={busy || changed}
                    aria-expanded={filterOpen}
                    onClick={() =>
                      setFilterOpen((open) => {
                        if (!open && !filterField && filterFields.length) setFilterField(filterFields[0]);
                        return !open;
                      })
                    }
                  >
                    <Filter size={14} /> 筛选{where ? " (1)" : ""}
                  </button>
                )}
                <button
                  className="pill db-export"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setExports({ x: r.left, y: r.bottom });
                  }}
                >
                  导出 / 复制 ▾
                </button>
                <ActionMenu
                  label="导出 / 复制"
                  contextOnly
                  context={exports}
                  onDismiss={() => setExports(undefined)}
                  items={[
                    {
                      label: "复制 JSON",
                      action: () =>
                        void writeText(JSON.stringify({ columns: shown.columns, rows: shown.rows })).catch(
                          (e) => fail(String(e)),
                        ),
                    },
                    {
                      label: "复制 CSV",
                      action: () => void writeText(resultCsv(shown)).catch((e) => fail(String(e))),
                    },
                    { label: "导出 CSV", action: () => exportAs("csv") },
                    { label: "导出 JSON", action: () => exportAs("json") },
                    ...(kind === "table" && !preview
                      ? [{ label: "导出 SQL", action: () => exportAs("sql") }]
                      : []),
                  ]}
                />
              </>
            }
            belowTools={
              kind === "table" &&
              !preview &&
              filterOpen && (
                <div className="db-filter-panel" role="search" aria-label="表格筛选">
                  <label className="db-filter-check">
                    <input
                      type="checkbox"
                      checked={Boolean(filterField)}
                      onChange={(e) => setFilterField(e.target.checked ? (filterFields[0] ?? "") : "")}
                    />
                  </label>
                  {!filterAdvanced ? (
                    <>
                      <SelectField
                        label="筛选字段"
                        value={filterField}
                        change={setFilterField}
                        options={[
                          { value: "", label: "选择字段" },
                          ...filterFields.map((field) => ({ value: field, label: field })),
                        ]}
                      />
                      <SelectField
                        label="筛选运算符"
                        value={filterOperator}
                        change={setFilterOperator}
                        options={[
                          { value: "contains", label: "包含" },
                          { value: "equals", label: "等于" },
                          { value: "not_equals", label: "不等于" },
                          { value: "greater", label: "大于" },
                          { value: "less", label: "小于" },
                          { value: "empty", label: "为空" },
                        ]}
                      />
                      <input
                        type="search"
                        aria-label="筛选值"
                        value={filterValue}
                        disabled={filterOperator === "empty"}
                        placeholder={filterOperator === "empty" ? "无需输入" : "输入值，回车筛选"}
                        onChange={(e) => setFilterValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyFilter();
                          }
                        }}
                      />
                    </>
                  ) : (
                    <input
                      className="db-filter-advanced"
                      type="search"
                      aria-label="服务端 WHERE"
                      value={whereDraft}
                      placeholder="输入 WHERE 条件，例如 id > 10 AND enabled = 1"
                      onChange={(e) => setWhereDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          applyFilter();
                        }
                      }}
                    />
                  )}
                  <button type="button" className="pill primary" disabled={busy || changed} onClick={applyFilter}>
                    应用
                  </button>
                  <button
                    type="button"
                    className="pill"
                    disabled={busy || changed || !where}
                    onClick={clearFilter}
                  >
                    清除
                  </button>
                  <button
                    type="button"
                    className="pill db-filter-mode"
                    onClick={() => setFilterAdvanced((advanced) => !advanced)}
                  >
                    {filterAdvanced ? "可视化筛选" : "手写 WHERE"}
                  </button>
                </div>
              )
            }
            footer={
              <>
                <span className="db-status-path" title={targetLabel(p)}>
                  {p.engine === "SQLite"
                    ? p.path
                    : [p.user + "@" + p.host + ":" + p.port, p.database, p.schema].filter(Boolean).join(" / ")}
                </span>
                <span className="db-status-meta">
                  {busy
                    ? "处理中…"
                    : (result.write
                        ? "影响 " + page.affected + " 行"
                        : shown.rows.length
                          ? "第 " + (result.offset + 1) + "–" + (result.offset + shown.rows.length) + " 行"
                          : "0 行") +
                      " · " +
                      page.elapsedMs +
                      " ms" +
                      (page.hasMore ? " · 还有更多" : "")}
                </span>
                {!preview && !result.write && (
                  <div className="db-page-controls">
                    <SelectField
                      label="每页行数"
                      disabled={busy || changed}
                      value={String(size)}
                      change={(v) => {
                        limit(+v);
                        void load([result.sql], 0, +v);
                      }}
                      options={["100", "500", "1000"].map((value) => ({ value, label: value }))}
                    />
                    <IconButton
                      label="上一页"
                      disabled={busy || changed || !result.offset}
                      onClick={() => void load([result.sql], Math.max(0, result.offset - page.pageSize))}
                    >
                      <ChevronLeft size={15} />
                    </IconButton>
                    <IconButton
                      label="下一页"
                      disabled={busy || changed || !page.hasMore}
                      onClick={() => void load([result.sql], result.offset + page.rows.length)}
                    >
                      <ChevronRight size={15} />
                    </IconButton>
                  </div>
                )}
              </>
            }
            sort={
              editor || preview
                ? undefined
                : {
                    disabled: busy || changed,
                    direction: (c) =>
                        result.sql === baseTableSql + " ORDER BY " + quoteIdent(p, c) + " ASC"
                        ? "ascending"
                        : result.sql === baseTableSql + " ORDER BY " + quoteIdent(p, c) + " DESC"
                          ? "descending"
                          : "none",
                    toggle: (c) => {
                      const order = baseTableSql + " ORDER BY " + quoteIdent(p, c);
                      void load([
                        result.sql === order + " ASC"
                          ? order + " DESC"
                          : result.sql === order + " DESC"
                            ? baseTableSql
                            : order + " ASC",
                      ]);
                    },
                  }
            }
            p={p}
            offset={result.offset}
            page={shown}
            table={kind === "table" && !preview && !busy ? name : undefined}
            keys={schema?.keys ?? []}
            fail={fail}
            changed={(v) => {
              dirty(v);
              mark(v);
            }}
            reload={() => void load([result.sql], result.offset)}
          />
        </>
      )}
      {pending && (
        <Modal title="确认执行写入" dismiss={() => confirm(undefined)}>
          <div className="dialog-content">
            <strong>{targetLabel(p)}</strong>
            {pending.length > 1 && (
              <p>
                {atomic(pending)
                  ? "在同一事务中执行，回滚需要表引擎支持。"
                  : "本批包含非事务语句，将逐条提交，出错前的更改可能保留。"}
              </p>
            )}
            {pending.some((s) => sqlAction(s).danger) && (
              <div className="warning-box">包含删除对象或没有 WHERE 条件的整表操作。</div>
            )}
            <pre className="command-output">{pending.join(";\n")}</pre>
          </div>
          <footer className="dialog-actions">
            <button className="pill" data-modal-focus onClick={() => confirm(undefined)}>
              取消
            </button>
            <button
              className="pill danger"
              onClick={() => {
                confirm(undefined);
                void load(pending, 0, size, true);
              }}
            >
              确认执行
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
