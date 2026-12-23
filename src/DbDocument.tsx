import { containsDdlStatement } from "./dbSqlHelpers";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Info,
  RefreshCw,
  TableProperties,
  Filter,
  Plus,
  Minus,
  X, Lock, Unlock } from "lucide-react";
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
import { DbObjectInfoPane } from "./DbObjectInfoPane";
import { DbWriteConfirmModal } from "./DbWriteConfirmModal";
import { DbFilterPanel } from "./DbFilterPanel";
import { analyzeExplainRisks } from "./dbExplainUtils";
import {
  buildRuleClause,
  buildWhereFromRules,
  FILTER_OP_OPTIONS,
  makeRule,
  NO_VALUE_OPS,
  type FilterOp,
  type FilterRule,
} from "./dbFilterUtils";
import { atomic, statements, sqlAction } from "./sqlBatch";
import { resultCsv } from "./resultCsv";
import { resultMarkdown, resultTsv, singleTableFromSelect } from "./dbExtraUtils";
import type { SavedQuery } from "./savedQueries";
const Sql = lazy(() => import("./DbSql").then((m) => ({ default: m.DbSql })));
const DesignGrid = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbDesignGrid })));
const IndexDesigner = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbIndexDesigner })));
const TableOptions = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbTableOptions })));
const ForeignKeys = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbForeignKeys })));
type Kind = "query" | "design" | "table" | "view";
type Result = { id: string; page: Page; offset: number; sql: string; write: boolean };
type ExecLog = {
  id: string;
  time: string;
  sql: string;
  ok: boolean;
  elapsedMs?: number;
  affected?: number;
  rows?: number;
  error?: string;
};
type SortSpec = { col: string; dir: "ASC" | "DESC" };
type Props = {
  tab: { p: Target; kind: Kind; name: string; seed?: string; queryId?: string };
  infoHost?: HTMLElement | null;
  targets: Target[];
  tables?: string[];
  open: (p: Target, kind: Kind, name: string, seed?: string) => void;
  refresh: () => Promise<unknown>;
  dirty: (changed: boolean) => void;
  retarget: (p: Target) => void;
  onQuerySaved?: (saved: SavedQuery) => void;
};
export function DbDocument({ tab, infoHost, targets, tables, open, dirty, refresh, retarget, onQuerySaved }: Props) {
  const { p, kind, name } = tab;
  const preview = previewOnly(p.engine),
    editor = kind === "query",
    design = kind === "design";
  const [exports, setExports] = useState<{ x: number; y: number }>();
  const [refreshMenu, setRefreshMenu] = useState<{ x: number; y: number }>();
  const [exporting, setExporting] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<"info" | "ddl">("info");
  const [infoWidth, setInfoWidth] = useState(280);
  const [infoLoading, setInfoLoading] = useState(false);
  const [infoDdl, setInfoDdl] = useState("");
  const [infoDdlLoading, setInfoDdlLoading] = useState(false);
  const [ddlCopied, setDdlCopied] = useState(false);
  const [tableInfo, setTableInfo] = useState<[string, string][]>([]);
  const resultTabsRef = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const [overflow, setOverflow] = useState(false);
  const [locked, lock] = useState(() => p.colorTag === "prod"),
    [busy, wait] = useState(false),
    [pending, confirm] = useState<string[]>(),
    [prodConfirmText, setProdConfirmText] = useState("");
  const [schema, setSchema] = useState<Structure>();
  const [editMeta, setSqlEditMeta] = useState<{ resultId: string; table: string; keys: string[] }>();
  const [fkMap, setFkMap] = useState<Record<string, { refTable: string; refCol: string }>>({});
  const [results, setResults] = useState<Result[]>([]),
    [index, choose] = useState(0),
    [showMessages, setShowMessages] = useState(false),
    [showResultDiff, setShowResultDiff] = useState(false),
    [execLogs, setExecLogs] = useState<ExecLog[]>([]),
    [sorts, setSorts] = useState<SortSpec[]>([]),
    [totalCount, setTotalCount] = useState<number | null>(null),
    [counting, setCounting] = useState(false),
    [autoRefreshSec, setAutoRefreshSec] = useState(0);
  const [error, fail] = useState(""),
    [where, setWhere] = useState(""),
    [whereCount, setWhereCount] = useState(0),
    [whereDraft, setWhereDraft] = useState(""),
    [filterOpen, setFilterOpen] = useState(false),
    [filterAdvanced, setFilterAdvanced] = useState(false),
    [filterRules, setFilterRules] = useState<FilterRule[]>([]),
    [size, limit] = useState(100),
    [pageInput, setPageInput] = useState("1");
  const [changed, mark] = useState(false);
  const result = results[index],
    page = result?.page;
  const sqlEditMeta = editMeta?.resultId === result?.id ? editMeta : undefined;
  useEffect(() => {
    const strip = resultTabsRef.current;
    const bar = strip?.parentElement;
    if (!strip || !bar) return;
    const measure = () => {
      // Include the space occupied by both arrows to avoid keeping them after a resize.
      const arrows = bar.querySelectorAll<HTMLElement>(".db-result-arrow");
      const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
      let available = strip.clientWidth;
      arrows.forEach((button) => {
        available += button.offsetWidth + gap;
      });
      setOverflow(strip.scrollWidth > available);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    for (const child of strip.children) observer.observe(child);
    measure();
    return () => observer.disconnect();
  }, [editor, results, execLogs.length]);
  function scrollArrow(direction: -1 | 1) {
    if (!overflow) return null;
    const Arrow = direction < 0 ? ChevronLeft : ChevronRight;
    const label = direction < 0 ? "向左滚动结果标签" : "向右滚动结果标签";
    return (
      <button type="button" className="db-result-action db-result-arrow" title={label} aria-label={label}
        onClick={() => resultTabsRef.current?.scrollBy({ left: direction * 240, behavior: "smooth" })}>
        <Arrow size={13} />
      </button>
    );
  }
  useEffect(() => {
    if (!infoOpen || kind !== "table" || preview) return;
    let alive = true;
    setInfoLoading(true);
    const eng = driver(p.engine);
    const regEsc = ident(p, name).replaceAll("'", "''");
    const tblEsc = name.replaceAll("'", "''");
    const dbEsc = (p.database ?? "").replaceAll("'", "''");
    const infoSql =
      eng === "PostgreSQL"
        ? `SELECT GREATEST(reltuples::bigint, 0), pg_size_pretty(pg_relation_size('${regEsc}')), pg_size_pretty(pg_indexes_size('${regEsc}')), obj_description('${regEsc}'::regclass) FROM pg_class WHERE oid = '${regEsc}'::regclass LIMIT 1`
        : eng === "SQLite"
          ? `SELECT COUNT(*) FROM ${ident(p, name)}`
          : `SELECT ENGINE, TABLE_ROWS, AUTO_INCREMENT, ROUND(DATA_LENGTH/1024, 1), ROUND(INDEX_LENGTH/1024, 1), TABLE_COLLATION, CREATE_TIME, UPDATE_TIME, TABLE_COMMENT, ROW_FORMAT, ROUND(DATA_FREE/1024, 1) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${dbEsc}' AND TABLE_NAME = '${tblEsc}' LIMIT 1`;
    void query(p, infoSql, 0, 10, false)
      .then((res) => {
        if (!alive) return;
        const r = res.rows[0] ?? [];
        if (eng === "PostgreSQL") {
          setTableInfo([
            ["估算行数", r[0] ?? "-"],
            ["数据大小", r[1] ?? "-"],
            ["索引大小", r[2] ?? "-"],
            ["表注释", r[3] || "-"],
          ]);
        } else if (eng === "SQLite") {
          setTableInfo([
            ["行数", r[0] ?? "-"],
            ["引擎", "SQLite"],
          ]);
        } else {
          setTableInfo([
            ["行数 (估算)", r[1] ?? "-"],
            ["存储引擎", r[0] ?? "-"],
            ["自动递增", r[2] ?? "-"],
            ["行格式", r[9] ?? "-"],
            ["数据大小", r[3] ? `${r[3]} KB` : "-"],
            ["索引大小", r[4] ? `${r[4]} KB` : "-"],
            ["可用空间", r[10] ? `${r[10]} KB` : "-"],
            ["排序规则", r[5] ?? "-"],
            ["创建时间", r[6] ?? "-"],
            ["更新时间", r[7] ?? "-"],
            ["表注释", r[8] || "-"],
          ]);
        }
      })
      .catch(() => {
        if (alive) setTableInfo([["状态", "无法获取表元信息"]]);
      })
      .finally(() => {
        if (alive) setInfoLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [infoOpen, kind, preview, p, name]);
  useEffect(() => {
    if (!infoOpen || infoTab !== "ddl" || kind !== "table" || preview) return;
    if (schema?.ddl) {
      setInfoDdl(schema.ddl);
      return;
    }
    let alive = true;
    setInfoDdlLoading(true);
    void structure(p, name)
      .then((s) => {
        if (alive) setInfoDdl(s.ddl || "-- 暂无建表语句");
      })
      .catch((e) => {
        if (alive) setInfoDdl("-- 获取建表语句失败：" + String(e));
      })
      .finally(() => {
        if (alive) setInfoDdlLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [infoOpen, infoTab, kind, preview, p, name, schema?.ddl]);
  const currentPage = result && page ? Math.floor(result.offset / Math.max(1, page.pageSize)) + 1 : 1;
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);
  const quoted = ident(p, name);
  const sql = "SELECT * FROM " + quoted;
  function tableSql(condition = where) {
    const text = condition.trim().replace(/^where\s+/i, "");
    if (!text) return sql;
    if (/[;\0]/.test(text)) throw Error("WHERE 条件不能包含分号或空字符");
    return sql + " WHERE " + text;
  }
  function tableSqlWithSort(condition = where, nextSorts = sorts) {
    const base = tableSql(condition);
    if (!nextSorts.length) return base;
    return base + " ORDER BY " + nextSorts.map((s) => quoteIdent(p, s.col) + " " + s.dir).join(", ");
  }
  const engines = targets.filter((v) => !previewOnly(v.engine));
  const filterFields = page?.columns ?? schema?.fields.columns ?? [];
  function buildVisualWhere() {
    return buildWhereFromRules(filterRules, (col) => quoteIdent(p, col));
  }
  function applyWhereDraft() {
    const condition = whereDraft.trim().replace(/^where\s+/i, "");
    setTotalCount(null);
    if (!condition) {
      setWhere("");
      setWhereCount(0);
      void load([tableSqlWithSort("", sorts)], 0);
      return;
    }
    setWhere(condition);
    setWhereCount(1);
    void load([tableSqlWithSort(condition, sorts)], 0);
  }
  function applyFilter() {
    try {
      if (filterAdvanced) return void applyWhereDraft();
      const { condition, count } = buildVisualWhere();
      setTotalCount(null);
      setWhere(condition);
      setWhereCount(count);
      void load([tableSqlWithSort(condition, sorts)], 0);
    } catch (e) {
      fail(String(e));
    }
  }
  function clearFilter() {
    setWhere("");
    setWhereCount(0);
    setWhereDraft("");
    setTotalCount(null);
    setFilterRules(filterFields.length ? [makeRule(filterFields[0])] : []);
    void load([tableSqlWithSort("", sorts)], 0);
  }
  function applyQuickFilter(column: string, operator: "equals" | "not_equals" | "is_null", value: string) {
    const rule: FilterRule = {
      id: crypto.randomUUID(),
      enabled: true,
      logic: "AND",
      field: column,
      operator,
      value,
    };
    const nextRules = [rule];
    setFilterAdvanced(false);
    setFilterOpen(true);
    setFilterRules(nextRules);
    try {
      const clause = buildRuleClause(rule, (col) => quoteIdent(p, col));
      setTotalCount(null);
      setWhere(clause);
      setWhereCount(1);
      void load([tableSqlWithSort(clause, sorts)], 0);
    } catch (e) {
      fail(String(e));
    }
  }
  async function fetchTotalCount() {
    if (counting || busy || preview || editor) return;
    setCounting(true);
    try {
      const text = where.trim().replace(/^where\s+/i, "");
      const countSql = "SELECT COUNT(*) AS cnt FROM " + quoted + (text ? " WHERE " + text : "");
      const res = await query(p, countSql, 0, 1, false);
      const n = Number(res.rows[0]?.[0]);
      if (Number.isFinite(n)) setTotalCount(n);
    } catch (e) {
      fail("统计总数失败 · " + String(e));
    } finally {
      setCounting(false);
    }
  }
  function updateRule(id: string, patch: Partial<FilterRule>) {
    setFilterRules((old) => old.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  function removeRule(id: string) {
    setFilterRules((old) => old.filter((r) => r.id !== id));
  }
  function addRule() {
    setFilterRules((old) => [...old, makeRule(filterFields[0] ?? "")]);
  }
  function jumpToPage() {
    if (!result || !page || busy || changed) return;
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setPageInput(String(currentPage));
      return;
    }
    if (parsed === currentPage) return;
    void load([result.sql], (parsed - 1) * page.pageSize);
  }
  async function load(items: string[], offset = 0, count = size, writing = false) {
    if (busy) return;
    const requestId = ++generation.current;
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
        if (requestId !== generation.current) return;
        const nowStr = new Date().toLocaleTimeString();
        setResults(pages.map((page, i) => ({ id: crypto.randomUUID(), page, offset: 0, sql: items[i], write: true })));
        if (editor) {
          setExecLogs((old) => [
            ...pages.map((pg, i) => ({
              id: crypto.randomUUID(),
              time: nowStr,
              sql: items[i],
              ok: true,
              elapsedMs: pg.elapsedMs,
              affected: pg.affected ?? undefined,
              rows: pg.rows.length,
            })),
            ...old,
          ].slice(0, 100));
          setShowMessages(false);
          setShowResultDiff(false);
        }
        choose(0);
        return;
      }
      for (const statement of items) {
        const mutate = writing && sqlAction(statement).write;
        const page = await query(p, statement, offset, count, mutate, preview ? name : undefined);
        if (requestId !== generation.current) return;
        if (kind === "table" && !page.columns.length && metadata)
          page.columns = metadata.fields.rows.map((r) => r[p.engine === "SQLite" ? 1 : 0]!);
        next.push({ id: crypto.randomUUID(), page, sql: statement, offset, write: mutate });
        if (editor) {
          setExecLogs((old) => [
            {
              id: crypto.randomUUID(),
              time: new Date().toLocaleTimeString(),
              sql: statement,
              ok: true,
              elapsedMs: page.elapsedMs,
              affected: page.affected ?? undefined,
              rows: page.rows.length,
            },
            ...old,
          ].slice(0, 100));
        }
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
        setResults((old) => old.map((r) => (r.id === result?.id ? next[0] : r)));
      } else {
        setResults(next);
        choose(0);
        if (editor) {
          setShowMessages(false);
          setShowResultDiff(false);
        }
      }
      if (!editor && next[0] && !next[0].page.hasMore) {
        setTotalCount(offset + next[0].page.rows.length);
      }
      if (writing && items.some(containsDdlStatement)) {
        window.dispatchEvent(new CustomEvent("kavro-db-ddl", { detail: scope(p) }));
        await refresh();
      }
    } catch (e) {
      if (requestId !== generation.current) return;
      const msg =
        (items.length > 1 ? "已执行 " + completed + " / " + items.length + " 条，已提交的更改仍生效。" : "") +
        String(e);
      fail(msg);
      if (editor) {
        setExecLogs((old) => [
          {
            id: crypto.randomUUID(),
            time: new Date().toLocaleTimeString(),
            sql: items[completed] ?? items[0] ?? "",
            ok: false,
            error: msg,
          },
          ...old,
        ].slice(0, 100));
        setShowResultDiff(false);
        setShowMessages(true);
      }
    } finally {
      if (requestId === generation.current) wait(false);
    }
  }
  useEffect(() => {
    if (!autoRefreshSec || editor || design || preview || changed) return;
    const id = window.setInterval(() => {
      if (!busy && result) void load([result.sql], result.offset);
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(id);
  }, [autoRefreshSec, editor, design, preview, changed, busy, result?.sql, result?.offset]);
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
    if (changed) return fail("请先保存或放弃当前结果的编辑。");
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
  function exportAs(format: "csv" | "json" | "sql" | "md", data: Page | undefined = shown) {
    if (!data) return;
    try {
      const text =
        format === "csv"
          ? "\ufeff" + resultCsv(data)
          : format === "md"
            ? resultMarkdown(data)
            : format === "json"
              ? JSON.stringify({ columns: data.columns, rows: data.rows }, null, 2)
              : inserts(
                  p,
                  name,
                  data,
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
  async function exportAll(format: "csv" | "json" | "sql" | "md") {
    if (!result || exporting) return;
    setExporting("正在准备导出…");
    fail("");
    try {
      const allRows: Page["rows"] = [];
      let cols = result.page.columns;
      let offset = 0;
      const chunk = 1000;
      const maxRows = 100000;
      while (allRows.length < maxRows) {
        const batch = await query(p, result.sql, offset, chunk, false);
        if (!cols.length) cols = batch.columns;
        allRows.push(...batch.rows);
        setExporting(`导出中 ${allRows.length} 行…`);
        if (!batch.hasMore || !batch.rows.length) break;
        offset += batch.rows.length;
      }
      exportAs(format, { ...result.page, columns: cols, rows: allRows });
    } catch (e) {
      fail("全量导出失败 · " + String(e));
    } finally {
      setExporting("");
    }
  }
  const columnTypes = schema
    ? Object.fromEntries(
        schema.fields.rows
          .map((r) => [String(r[p.engine === "SQLite" ? 1 : 0] ?? ""), String(r[p.engine === "SQLite" ? 2 : 1] ?? "")])
          .filter(([k]) => Boolean(k)),
      )
    : undefined;
  useEffect(() => {
    if (!editor || preview || !result?.sql || result.write) {
      setSqlEditMeta(undefined);
      return;
    }
    const tbl = singleTableFromSelect(result.sql);
    if (!tbl || (tables?.length && !tables.includes(tbl))) {
      setSqlEditMeta(undefined);
      return;
    }
    let alive = true;
    void structure(p, tbl, false, false)
      .then((meta) => {
        if (alive && meta.keys.length) setSqlEditMeta({ resultId: result.id, table: tbl, keys: meta.keys });
        else if (alive) setSqlEditMeta(undefined);
      })
      .catch(() => {
        if (alive) setSqlEditMeta(undefined);
      });
    return () => {
      alive = false;
    };
  }, [editor, preview, result?.id, result?.sql, result?.write, p.id, p.database, p.schema]);
  useEffect(() => {
    if (kind !== "table" || preview) return;
    let alive = true;
    const eng = driver(p.engine);
    const loadFks = async () => {
      const map: Record<string, { refTable: string; refCol: string }> = {};
      if (p.engine === "SQLite") {
        const res = await query(p, `PRAGMA foreign_key_list(${ident(p, name)})`, 0, 100, false);
        for (const r of res.rows) {
          if (r[2] && r[3] && r[4]) map[r[3]] = { refTable: r[2], refCol: r[4] };
        }
      } else if (eng === "PostgreSQL") {
        const sc = (p.schema || "public").replaceAll("'", "''");
        const tblEsc = name.replaceAll("'", "''");
        const res = await query(
          p,
          `SELECT a.attname, c.confrelid::regclass::text, af.attname FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_namespace n ON n.oid=cl.relnamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) JOIN pg_attribute af ON af.attrelid=c.confrelid AND af.attnum=ANY(c.confkey) WHERE c.contype='f' AND n.nspname='${sc}' AND cl.relname='${tblEsc}'`,
          0,
          100,
          false,
        );
        for (const r of res.rows) {
          if (r[0] && r[1] && r[2]) {
            map[r[0]] = { refTable: r[1].replace(/^[^.]+\./, "").replace(/^"|"$/g, ""), refCol: r[2] };
          }
        }
      } else if (p.database) {
        const dbEsc = p.database.replaceAll("'", "''");
        const tblEsc = name.replaceAll("'", "''");
        const res = await query(
          p,
          `SELECT COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA='${dbEsc}' AND TABLE_NAME='${tblEsc}' AND REFERENCED_TABLE_NAME IS NOT NULL`,
          0,
          100,
          false,
        );
        for (const r of res.rows) {
          if (r[0] && r[1] && r[2]) map[r[0]] = { refTable: r[1], refCol: r[2] };
        }
      }
      if (alive) setFkMap(map);
    };
    void loadFks().catch(() => {});
    return () => {
      alive = false;
    };
  }, [kind, preview, p.id, p.database, p.schema, name]);
  const isRedisKeyView = driver(p.engine) === "Redis" && kind === "table";
  const shown = page;
  return (
    <>
      {!isRedisKeyView && !editor && (design || !page || preview) && (
        <div className="db-tools">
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
          {!preview && !design && kind === "table" && (
            <button className="pill" onClick={() => open(p, "design", name)}>
              <TableProperties size={14} /> 设计表
            </button>
          )}
          {busy && <span role="status">处理中…</span>}
        </div>
      )}
      {editor && (
        <Suspense>
          <Sql
            headerLeft={
              <>
                <div className="db-sql-target">
                  <SelectField
                    label="目标数据库"
                    disabled={busy || changed}
                    value={scope(p)}
                    options={engines.map((v) => ({ value: scope(v), label: shortTargetLabel(v) }))}
                    change={(id) => {
                      const nextTarget = engines.find((v) => scope(v) === id)!;
                      retarget(nextTarget);
                      setResults([]);
                      choose(0);
                      lock(nextTarget.colorTag === "prod");
                    }}
                  />
                </div>
                <IconButton
                  label={locked ? "只读锁定：已开启（点击解除）" : "只读锁定：未开启（点击锁定）"}
                  active={locked}
                  onClick={() => lock(!locked)}
                >
                  {locked ? <Lock size={14} /> : <Unlock size={14} />}
                </IconButton>
                <span className="db-sql-sep" aria-hidden="true" />
              </>
            }
            p={p}
            tables={tables}
            queryId={tab.queryId}
            queryName={tab.name}
            seed={tab.seed}
            execute={run}
            onSaved={onQuerySaved}
            onCancel={() => {
              generation.current++;
              wait(false);
              fail("已停止等待。已发送的 SQL 仍可能在数据库中执行。");
            }}
            onOpenTable={(tbl, asDesign) => open(p, asDesign ? "design" : "table", tbl)}
            busy={busy}
            fail={fail}
          />
        </Suspense>
      )}
      {["Redis", "MongoDB"].includes(driver(p.engine)) && (
        <DbObjects
          p={p}
          name={name}
          page={page}
          fail={fail}
          refresh={refresh}
          reloadKey={() => void load([sql])}
          loading={busy}
          show={(page) => {
            setResults([{ id: crypto.randomUUID(), page, offset: 0, sql: "", write: false }]);
          }}
        />
      )}
      {error && (
        <output className="warning-box" role="alert">
          {error}
        </output>
      )}
      {design && schema && (() => {
        const execDdl = async (ddl: string) => {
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
        };
        return (
          <>
            <div className="db-tools db-design-tools">
              <div className="db-design-tabs">
                {["字段", "索引", "外键", "选项", "DDL"].map((label, i) => (
                  <button key={label} className={"pill" + (index === i ? " primary" : "")} onClick={() => choose(i)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="db-design-tools-right">
                <DbDesign schema={schema} p={p} name={name} execute={execDdl} />
                <button className="pill" onClick={() => open(p, "table", name)}>
                  打开数据
                </button>
              </div>
            </div>
            {index === 4 ? (
              <pre className="command-output">{schema.ddl}</pre>
            ) : (
              <Suspense fallback={<p className="db-inspector-empty">正在加载设计器…</p>}>
                {index === 0 && <DesignGrid schema={schema} p={p} name={name} execute={execDdl} />}
                {index === 1 && <IndexDesigner schema={schema} p={p} name={name} execute={execDdl} />}
                {index === 2 && <ForeignKeys p={p} name={name} execute={execDdl} />}
                {index === 3 && <TableOptions p={p} name={name} execute={execDdl} />}
              </Suspense>
            )}
          </>
        );
      })()}
      {editor && (results.length > 0 || execLogs.length > 0) && (
        <div className="db-result-tabs" role="tablist" aria-label="查询输出">
          {scrollArrow(-1)}
          <div
            ref={resultTabsRef}
            className="db-result-tabs-scroll"
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.currentTarget.scrollWidth > e.currentTarget.clientWidth) {
                e.preventDefault();
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
          >
            <button
              type="button"
              role="tab"
              disabled={changed}
              aria-selected={showMessages}
              className={"db-result-tab" + (showMessages ? " active" : "")}
              onClick={() => {
                setShowResultDiff(false);
                setShowMessages(true);
              }}
            >
              消息 ({execLogs.length})
            </button>
            {results.map((r, i) => {
              const active = !showMessages && !showResultDiff && index === i;
              return (
                <div key={r.id} className={"db-result-tab-wrap" + (active ? " active" : "")}>
                  <button
                    type="button"
                    role="tab"
                    disabled={changed && !active}
                    aria-selected={active}
                    className={"db-result-tab" + (active ? " active" : "")}
                    onClick={() => {
                      setShowMessages(false);
                      setShowResultDiff(false);
                      choose(i);
                    }}
                  >
                    结果 {i + 1}
                    {r.write ? ` (${r.page.affected ?? 0})` : ` (${r.page.rows.length})`}
                  </button>
                  <button
                    type="button"
                    className="db-result-action"
                    disabled={busy || (changed && index === i)}
                    title="关闭此结果页签"
                    aria-label={`关闭结果 ${i + 1}`}
                    onClick={() => {
                      const next = results.filter((_, idx) => idx !== i);
                      setResults(next);
                      if (next.length < 2) setShowResultDiff(false);
                      if (next.length === 0) {
                        if (execLogs.length > 0) setShowMessages(true);
                        choose(0);
                      } else if (index >= next.length) {
                        choose(next.length - 1);
                      } else if (i < index) {
                        choose(index - 1);
                      }
                    }}
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
            {results.length >= 2 && (
              <button
                type="button"
                role="tab"
                disabled={changed}
                aria-selected={showResultDiff}
                className={"db-result-tab" + (showResultDiff ? " active" : "")}
                onClick={() => {
                  setShowMessages(false);
                  setShowResultDiff(true);
                }}
              >
                结果 1 vs 2 对比
              </button>
            )}
          </div>
          {scrollArrow(1)}
          <IconButton
            label="关闭结果面板"
            disabled={busy || changed}
            onClick={() => {
              setResults([]);
              setExecLogs([]);
              setShowMessages(false);
              setShowResultDiff(false);
            }}
          >
            <X size={14} />
          </IconButton>
        </div>
      )}
      {editor && showResultDiff && results.length >= 2 && (() => {
        const a = results[0].page;
        const b = results[1].page;
        const setA = new Set(a.rows.map((r) => JSON.stringify(r)));
        const setB = new Set(b.rows.map((r) => JSON.stringify(r)));
        const onlyA = a.rows.filter((r) => !setB.has(JSON.stringify(r)));
        const onlyB = b.rows.filter((r) => !setA.has(JSON.stringify(r)));
        return (
          <div className="db-exec-log">
            <div className="db-ok-box">
              结果 1 共 {a.rows.length} 行，结果 2 共 {b.rows.length} 行 · 仅结果 1 有 {onlyA.length} 行 · 仅结果 2 有 {onlyB.length} 行
            </div>
            {onlyA.slice(0, 50).map((r, i) => (
              <div key={"a" + i} className="db-exec-log-item" data-ok="false">
                <strong>- 仅结果 1</strong>
                <code>{r.map((v) => v ?? "NULL").join(" | ")}</code>
              </div>
            ))}
            {onlyB.slice(0, 50).map((r, i) => (
              <div key={"b" + i} className="db-exec-log-item" data-ok="true">
                <strong>+ 仅结果 2</strong>
                <code>{r.map((v) => v ?? "NULL").join(" | ")}</code>
              </div>
            ))}
          </div>
        );
      })()}
      {editor && showMessages && (
        <div className="db-exec-log">
          {execLogs.length ? (
            execLogs.map((entry) => (
              <div key={entry.id} className="db-exec-log-item" data-ok={entry.ok}>
                <div className="db-exec-log-head">
                  <span>{entry.time}</span>
                  <strong>{entry.ok ? "OK" : "ERROR"}</strong>
                  {entry.elapsedMs != null && <span>{entry.elapsedMs} ms</span>}
                  {entry.affected != null && <span>影响 {entry.affected} 行</span>}
                  {entry.ok && entry.affected == null && entry.rows != null && <span>返回 {entry.rows} 行</span>}
                </div>
                <code>{entry.sql}</code>
                {entry.error && <div className="db-exec-log-err">{entry.error}</div>}
              </div>
            ))
          ) : (
            <p className="db-inspector-empty">暂无执行记录</p>
          )}
        </div>
      )}
      {page && !isRedisKeyView && !(editor && (showMessages || showResultDiff)) && (() => {
        const explainRisks = analyzeExplainRisks(result.sql, page.columns, page.rows);
        return (
        <div className="db-grid-stage">
          <div className="db-grid-main">
          {explainRisks.length > 0 && (
            <div className="db-explain-banner">
              <AlertTriangle size={14} />
              <div className="db-explain-list">
                {explainRisks.map((risk, i) => (
                  <span key={i} className={"db-explain-chip " + risk.level}>
                    {risk.text}
                  </span>
                ))}
              </div>
            </div>
          )}
          <DbGrid
            key={editor ? result.id : undefined}
            sqlPreview={result.sql}
            tools={
              <>
                {!editor && !preview && (
                  <div className="db-refresh-split">
                    <button
                      type="button"
                      className={"pill" + (autoRefreshSec > 0 ? " primary" : "")}
                      disabled={busy || changed}
                      onClick={() => void load([result.sql], result.offset)}
                    >
                      <RefreshCw size={13} className={busy ? "db-spin" : undefined} /> 刷新
                      {autoRefreshSec > 0 ? ` (${autoRefreshSec}s)` : ""}
                    </button>
                    <button
                      type="button"
                      className="pill db-refresh-caret"
                      aria-label="自动刷新间隔"
                      title="设置自动刷新间隔"
                      disabled={changed}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setRefreshMenu({ x: r.left, y: r.bottom });
                      }}
                    >
                      <ChevronDown size={13} />
                    </button>
                    <ActionMenu
                      label="自动刷新间隔"
                      contextOnly
                      context={refreshMenu}
                      onDismiss={() => setRefreshMenu(undefined)}
                      items={[
                        { label: `手动刷新${autoRefreshSec === 0 ? " ✓" : ""}`, action: () => setAutoRefreshSec(0) },
                        { label: `每 3 秒刷新${autoRefreshSec === 3 ? " ✓" : ""}`, action: () => setAutoRefreshSec(3) },
                        { label: `每 5 秒刷新${autoRefreshSec === 5 ? " ✓" : ""}`, action: () => setAutoRefreshSec(5) },
                        { label: `每 10 秒刷新${autoRefreshSec === 10 ? " ✓" : ""}`, action: () => setAutoRefreshSec(10) },
                        { label: `每 30 秒刷新${autoRefreshSec === 30 ? " ✓" : ""}`, action: () => setAutoRefreshSec(30) },
                      ]}
                    />
                  </div>
                )}

                {kind === "table" && !preview && (
                  <button
                    type="button"
                    className={"pill db-filter-toggle" + (where ? " primary" : "")}
                    disabled={busy || changed}
                    aria-expanded={filterOpen}
                    onClick={() =>
                      setFilterOpen((open) => {
                        if (!open && !filterRules.length && filterFields.length) {
                          setFilterRules([makeRule(filterFields[0])]);
                        }
                        return !open;
                      })
                    }
                  >
                    <Filter size={14} /> 筛选{whereCount ? " (" + whereCount + ")" : ""}
                  </button>
                )}
                {!editor && !preview && kind === "table" && (
                  <button
                    type="button"
                    className="pill"
                    onClick={() => open(p, "design", name)}
                  >
                    <TableProperties size={14} /> 设计表
                  </button>
                )}
              </>
            }
            toolsRight={
              <>
                <button
                  className="pill db-export"
                  disabled={Boolean(exporting)}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setExports({ x: r.left, y: r.bottom });
                  }}
                >
                  {exporting || "导出 / 复制 ▾"}
                </button>
                {!editor && !preview && kind === "table" && (
                  <button
                    type="button"
                    className={"pill" + (infoOpen ? " primary" : "")}
                    title="显示/隐藏表对象信息侧栏"
                    onClick={() => setInfoOpen((v) => !v)}
                  >
                    <Info size={13} /> 对象信息
                  </button>
                )}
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
                    {
                      label: "复制为 Excel / 飞书表格",
                      action: () => void writeText(resultTsv(shown)).catch((e) => fail(String(e))),
                    },
                    {
                      label: "复制为 Markdown 表格",
                      action: () => void writeText(resultMarkdown(shown)).catch((e) => fail(String(e))),
                    },
                    { label: "导出当前页 CSV (Excel UTF-8)", separated: true, action: () => exportAs("csv") },
                    { label: "导出当前页 JSON", action: () => exportAs("json") },
                    { label: "导出当前页 Markdown", action: () => exportAs("md") },
                    ...(kind === "table" && !preview
                      ? [{ label: "导出当前页 SQL", action: () => exportAs("sql") }]
                      : []),
                    ...(!preview && !result.write
                      ? [
                          { label: "导出全量 CSV (Excel UTF-8)", separated: true, action: () => void exportAll("csv") },
                          { label: "导出全量 JSON", action: () => void exportAll("json") },
                          { label: "导出全量 Markdown", action: () => void exportAll("md") },
                          ...(kind === "table"
                            ? [{ label: "导出全量 SQL", action: () => void exportAll("sql") }]
                            : []),
                        ]
                      : []),
                  ]}
                />
              </>
            }
            belowTools={
              kind === "table" &&
              !preview &&
              filterOpen && (
                <DbFilterPanel
                  filterAdvanced={filterAdvanced}
                  setFilterAdvanced={setFilterAdvanced}
                  filterRules={filterRules}
                  filterFields={filterFields}
                  whereDraft={whereDraft}
                  setWhereDraft={setWhereDraft}
                  where={where}
                  busy={busy}
                  changed={changed}
                  updateRule={updateRule}
                  removeRule={removeRule}
                  addRule={addRule}
                  applyFilter={applyFilter}
                  clearFilter={clearFilter}
                />
              )
            }
            footer={
              <>
                <span className="db-status-meta">
                  {busy
                    ? "处理中…"
                    : (result.write
                        ? "影响 " + page.affected + " 行"
                        : shown.rows.length
                          ? "第 " + (result.offset + 1) + "–" + (result.offset + shown.rows.length) + " 行"
                          : "0 行") +
                      (totalCount != null && !editor && !result.write ? " / 共 " + totalCount + " 条" : "")}
                  {!busy && !editor && !preview && !result.write && page.hasMore && totalCount == null && (
                    <button
                      type="button"
                      className="db-count-btn"
                      disabled={counting}
                      onClick={() => void fetchTotalCount()}
                    >
                      {counting ? "统计中…" : "统计总数"}
                    </button>
                  )}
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
                      label="首页"
                      disabled={busy || changed || !result.offset}
                      onClick={() => void load([result.sql], 0)}
                    >
                      <ChevronsLeft size={15} />
                    </IconButton>
                    <IconButton
                      label="上一页"
                      disabled={busy || changed || !result.offset}
                      onClick={() => void load([result.sql], Math.max(0, result.offset - page.pageSize))}
                    >
                      <ChevronLeft size={15} />
                    </IconButton>
                    <label className="db-page-indicator" title="输入页码后回车跳转">
                      <span>第</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="当前页码"
                        disabled={busy || changed}
                        value={pageInput}
                        onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
                        onBlur={jumpToPage}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            jumpToPage();
                          }
                        }}
                      />
                      <span>
                        {totalCount != null
                          ? "/ " + Math.max(1, Math.ceil(totalCount / Math.max(1, page.pageSize))) + " 页"
                          : "页"}
                      </span>
                    </label>
                    <IconButton
                      label="下一页"
                      disabled={busy || changed || !page.hasMore}
                      onClick={() => void load([result.sql], result.offset + page.rows.length)}
                    >
                      <ChevronRight size={15} />
                    </IconButton>
                    {!editor && totalCount != null && (
                      <IconButton
                        label="末页"
                        disabled={
                          busy ||
                          changed ||
                          currentPage >= Math.max(1, Math.ceil(totalCount / Math.max(1, page.pageSize)))
                        }
                        onClick={() => {
                          const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, page.pageSize)));
                          void load([result.sql], (totalPages - 1) * page.pageSize);
                        }}
                      >
                        <ChevronsRight size={15} />
                      </IconButton>
                    )}
                  </div>
                )}
              </>
            }
            onQuickFilter={kind === "table" && !preview ? applyQuickFilter : undefined}
            foreignKeys={Object.keys(fkMap).length ? fkMap : undefined}
            onJumpFk={(refTable, refCol, val) =>
              open(
                p,
                "query",
                `${refTable} · ${refCol}=${val}`,
                `SELECT * FROM ${ident(p, refTable)} WHERE ${quoteIdent(p, refCol)} = '${val.replaceAll("'", "''")}'`,
              )
            }
            columnTypes={columnTypes}
            sort={
              editor || preview
                ? undefined
                : {
                    disabled: busy || changed,
                    count: sorts.length,
                    order: (c) => sorts.findIndex((s) => s.col === c) + 1,
                    clear: () => {
                      setSorts([]);
                      void load([tableSqlWithSort(where, [])], 0);
                    },
                    direction: (c) => {
                      const hit = sorts.find((s) => s.col === c);
                      return hit ? (hit.dir === "ASC" ? "ascending" : "descending") : "none";
                    },
                    toggle: (c, multi) => {
                      const existing = sorts.find((s) => s.col === c);
                      let next: SortSpec[];
                      if (multi) {
                        if (!existing) next = [...sorts, { col: c, dir: "ASC" }];
                        else if (existing.dir === "ASC")
                          next = sorts.map((s) => (s.col === c ? { ...s, dir: "DESC" } : s));
                        else next = sorts.filter((s) => s.col !== c);
                      } else {
                        if (!existing) next = [{ col: c, dir: "ASC" }];
                        else if (existing.dir === "ASC") next = [{ col: c, dir: "DESC" }];
                        else next = [];
                      }
                      setSorts(next);
                      void load([tableSqlWithSort(where, next)], 0);
                    },
                  }
            }
            p={p}
            offset={result.offset}
            page={shown}
            table={
              !preview && !busy
                ? kind === "table"
                  ? name
                  : editor && sqlEditMeta
                    ? sqlEditMeta.table
                    : undefined
                : undefined
            }
            keys={kind === "table" ? (schema?.keys ?? []) : (sqlEditMeta?.keys ?? [])}
            fail={fail}
            changed={(v) => {
              dirty(v);
              mark(v);
            }}
            reload={() => void load([result.sql], result.offset)}
          />
          </div>
        </div>
        );
      })()}
      {pending && (
        <DbWriteConfirmModal
          p={p}
          pending={pending}
          prodConfirmText={prodConfirmText}
          setProdConfirmText={setProdConfirmText}
          onCancel={() => {
            setProdConfirmText("");
            confirm(undefined);
          }}
          onConfirm={() => {
            setProdConfirmText("");
            confirm(undefined);
            void load(pending, 0, size, true);
          }}
        />
      )}
      {infoHost &&
        infoOpen &&
        !editor &&
        !preview &&
        kind === "table" &&
        createPortal(
          <DbObjectInfoPane
            name={name}
            width={infoWidth}
            setWidth={setInfoWidth}
            tab={infoTab}
            setTab={setInfoTab}
            infoLoading={infoLoading}
            tableInfo={tableInfo}
            ddlLoading={infoDdlLoading}
            ddl={infoDdl}
            ddlCopied={ddlCopied}
            setDdlCopied={setDdlCopied}
            onClose={() => setInfoOpen(false)}
            onError={fail}
          />,
          infoHost,
        )}
    </>
  );
}
