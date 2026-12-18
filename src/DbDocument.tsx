import { lazy, Suspense, useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  FileJson,
  FileSpreadsheet,
  RefreshCw,
  Columns3,
  FileCode2,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { caption, previewOnly } from "./DatabaseConnect";
import { type Target, query, structure, type Structure, type Page, scope, ident } from "./dbClient";
import { download, inserts } from "./dbDump";
import { targetLabel } from "./dbClient";
import { DbGrid } from "./DbGrid";
import { DbDesign } from "./DbDesign";
import { DbObjects } from "./DbObjects";
import { driver } from "./dbProfiles";
import { statements, sqlAction } from "./sqlBatch";
import { resultCsv } from "./resultCsv";
const Sql = lazy(() => import("./DbSql").then((m) => ({ default: m.DbSql })));
type Kind = "query" | "design" | "table" | "view";
type Result = { page: Page; offset: number; sql: string; write: boolean };
type Props = {
  tab: { p: Target; kind: Kind; name: string; seed?: string };
  targets: Target[];
  open: (p: Target, kind: Kind, name: string, seed?: string) => void;
  refresh: () => Promise<unknown>;
  dirty: (changed: boolean) => void;
  retarget: (p: Target) => void;
};
export function DbDocument({ tab, targets, open, dirty, refresh, retarget }: Props) {
  const { p, kind, name } = tab;
  const preview = previewOnly(p.engine),
    editor = kind === "query",
    design = kind === "design";
  const [write, allow] = useState(false),
    [busy, wait] = useState(false),
    [pending, confirm] = useState<string[]>();
  const [schema, setSchema] = useState<Structure>();
  const [results, setResults] = useState<Result[]>([]),
    [index, choose] = useState(0);
  const [error, fail] = useState(""),
    [filter, search] = useState(""),
    [size, limit] = useState(100);
  const [changed, mark] = useState(false);
  const [revision, bump] = useState(0);
  const result = results[index],
    page = result?.page;
  const quoted = ident(p, name);
  const sql = "SELECT * FROM " + quoted;
  const engines = targets.filter((v) => !previewOnly(v.engine));
  async function load(items: string[], offset = 0, count = size, writing = false) {
    if (busy) return;
    let completed = 0;
    wait(true);
    fail("");
    try {
      let metadata = schema;
      if (!editor && !preview && kind !== "view" && !schema) {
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
      bump((v) => v + 1);
      if (writing) await refresh();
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
  function run(source: string) {
    try {
      const items = statements(source);
      if (!items.length) return;
      if (write) confirm(items);
      else void load(items);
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
  const shown =
    page && filter
      ? {
          ...page,
          rows: page.rows.filter((row) => row.some((v) => v?.toLowerCase().includes(filter.toLowerCase()))),
        }
      : page;
  return (
    <>
      <div className="db-tools">
        {editor ? (
          <>
            <SelectField
              label="目标数据库"
              disabled={busy}
              value={scope(p)}
              options={engines.map((v) => ({ value: scope(v), label: targetLabel(v) }))}
              change={(id) => {
                retarget(engines.find((v) => scope(v) === id)!);
                setResults([]);
                choose(0);
                allow(false);
              }}
            />
            <label className="checkbox">
              <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
              写入模式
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
                <Columns3 size={15} />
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
      {editor && (
        <Suspense>
          <Sql p={p} seed={tab.seed} execute={run} busy={busy} write={write} fail={fail} />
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
            bump((v) => v + 1);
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
              preview={(ddl) => open(p, "query", "结构变更", ddl)}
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
          <div className="db-tools">
            {results.length > 1 &&
              results.map((_, i) => (
                <button key={i} className={index === i ? "pill primary" : "pill"} onClick={() => choose(i)}>
                  结果 {i + 1}
                </button>
              ))}
            <span>
              {result.write ? "影响 " + page.affected : page.rows.length} 行 · {page.elapsedMs} ms
              {result.write && page.hasMore ? " · 部分显示" : ""}
            </span>
            <input
              type="search"
              value={filter}
              disabled={changed}
              aria-label="筛选当前页"
              placeholder="筛选当前页"
              onChange={(e) => search(e.target.value)}
            />
            {!editor && !preview && (
              <SelectField
                label="排序"
                disabled={changed || busy}
                value={result.sql}
                change={(q) => void load([q])}
                options={[
                  { label: "默认排序", value: sql },
                  ...page.columns.flatMap((c) =>
                    ["ASC", "DESC"].map((d) => ({
                      label: c + " " + d,
                      value: sql + " ORDER BY " + ident(p, c) + " " + d,
                    })),
                  ),
                ]}
              />
            )}
            <IconButton
              label="复制结果"
              onClick={() => void writeText(resultCsv(shown)).catch((e) => fail(String(e)))}
            >
              <Copy size={14} />
            </IconButton>
            <IconButton label="导出 CSV" onClick={() => exportAs("csv")}>
              <FileSpreadsheet size={14} />
            </IconButton>
            <IconButton label="导出 JSON" onClick={() => exportAs("json")}>
              <FileJson size={14} />
            </IconButton>
            {kind === "table" && !preview && (
              <IconButton label="导出 SQL" onClick={() => exportAs("sql")}>
                <FileCode2 size={14} />
              </IconButton>
            )}
            {!preview && !result.write && (
              <>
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
              </>
            )}
          </div>
          <DbGrid
            key={JSON.stringify([index, revision, filter])}
            p={p}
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
            {pending.length > 1 && <p>各语句独立提交，出错后停止，之前成功的语句不会回滚。</p>}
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
