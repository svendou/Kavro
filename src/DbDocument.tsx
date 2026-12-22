import { lazy, Suspense, useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Info,
  Pin,
  PinOff,
  RefreshCw,
  TableProperties,
  Filter,
  Plus,
  Minus,
  X,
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
import { resultMarkdown, resultTsv, singleTableFromSelect } from "./dbExtraUtils";
import type { SavedQuery } from "./savedQueries";
const Sql = lazy(() => import("./DbSql").then((m) => ({ default: m.DbSql })));
const DesignGrid = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbDesignGrid })));
const IndexDesigner = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbIndexDesigner })));
const TableOptions = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbTableOptions })));
const ForeignKeys = lazy(() => import("./DbDesignGrid").then((m) => ({ default: m.DbForeignKeys })));
type Kind = "query" | "design" | "table" | "view";
type Result = { page: Page; offset: number; sql: string; write: boolean };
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
type FilterOp =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "greater"
  | "greater_eq"
  | "less"
  | "less_eq"
  | "starts_with"
  | "ends_with"
  | "empty"
  | "not_empty"
  | "is_null"
  | "not_null";
type FilterRule = {
  id: string;
  enabled: boolean;
  logic: "AND" | "OR";
  field: string;
  operator: FilterOp;
  value: string;
};
const NO_VALUE_OPS = new Set<FilterOp>(["empty", "not_empty", "is_null", "not_null"]);
const FILTER_OP_OPTIONS: { value: FilterOp; label: string }[] = [
  { value: "contains", label: "包含" },
  { value: "not_contains", label: "不包含" },
  { value: "equals", label: "等于" },
  { value: "not_equals", label: "不等于" },
  { value: "greater", label: "大于" },
  { value: "greater_eq", label: "大于等于" },
  { value: "less", label: "小于" },
  { value: "less_eq", label: "小于等于" },
  { value: "starts_with", label: "开头是" },
  { value: "ends_with", label: "结尾是" },
  { value: "empty", label: "为空" },
  { value: "not_empty", label: "非空" },
  { value: "is_null", label: "IS NULL" },
  { value: "not_null", label: "IS NOT NULL" },
];
function makeRule(field = ""): FilterRule {
  return {
    id: crypto.randomUUID(),
    enabled: true,
    logic: "AND",
    field,
    operator: "contains",
    value: "",
  };
}
type Props = {
  tab: { p: Target; kind: Kind; name: string; seed?: string; queryId?: string };
  targets: Target[];
  tables?: string[];
  open: (p: Target, kind: Kind, name: string, seed?: string) => void;
  refresh: () => Promise<unknown>;
  dirty: (changed: boolean) => void;
  retarget: (p: Target) => void;
  onQuerySaved?: (saved: SavedQuery) => void;
};
const DDL_KEYWORDS = new Set([
  "CREATE", "TABLE", "IF", "NOT", "EXISTS", "PRIMARY", "KEY", "UNIQUE", "INDEX",
  "FOREIGN", "REFERENCES", "CONSTRAINT", "AUTO_INCREMENT", "DEFAULT", "NULL",
  "COMMENT", "ENGINE", "CHARSET", "COLLATE", "CHARACTER", "SET", "ON", "UPDATE",
  "DELETE", "CASCADE", "RESTRICT", "UNSIGNED", "ZEROFILL", "CHECK", "ENUM",
  "INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "VARCHAR",
  "CHAR", "TEXT", "MEDIUMTEXT", "LONGTEXT", "JSON", "DATETIME", "TIMESTAMP",
  "DATE", "TIME", "DECIMAL", "FLOAT", "DOUBLE", "BLOB", "BOOLEAN", "BOOL",
  "CURRENT_TIMESTAMP", "ROW_FORMAT", "USING", "BTREE", "HASH", "KEY_BLOCK_SIZE",
]);

function renderDdlHighlighted(ddl: string) {
  const tokens = ddl.split(/(--[^\n]*|`[^`]*`|'(?:''|\\.|[^'\\])*'|\b[A-Za-z_][A-Za-z0-9_]*\b)/g);
  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (tok.startsWith("--")) return <span key={i} className="db-ddl-comment">{tok}</span>;
    if (tok.startsWith("`")) return <span key={i} className="db-ddl-ident">{tok}</span>;
    if (tok.startsWith("'")) return <span key={i} className="db-ddl-str">{tok}</span>;
    if (DDL_KEYWORDS.has(tok.toUpperCase())) return <span key={i} className="db-ddl-kw">{tok}</span>;
    return tok;
  });
}

export function DbDocument({ tab, targets, tables, open, dirty, refresh, retarget, onQuerySaved }: Props) {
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
  const [pinnedResults, setPinnedResults] = useState<{ id: string; label: string; result: Result }[]>([]);
  const [activePinnedId, setActivePinnedId] = useState<string | null>(null);
  const [locked, lock] = useState(() => p.colorTag === "prod"),
    [busy, wait] = useState(false),
    [pending, confirm] = useState<string[]>(),
    [prodConfirmText, setProdConfirmText] = useState("");
  const [schema, setSchema] = useState<Structure>();
  const [sqlEditMeta, setSqlEditMeta] = useState<{ table: string; keys: string[] }>();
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
  const pinnedActive = activePinnedId ? pinnedResults.find((item) => item.id === activePinnedId)?.result : undefined;
  const result = pinnedActive ?? results[index],
    page = result?.page;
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
  function ruleClause(rule: FilterRule) {
    if (!rule.field) throw Error("请选择筛选字段");
    const field = quoteIdent(p, rule.field);
    if (rule.operator === "empty") return "(" + field + " IS NULL OR " + field + " = '')";
    if (rule.operator === "not_empty") return "(" + field + " IS NOT NULL AND " + field + " <> '')";
    if (rule.operator === "is_null") return field + " IS NULL";
    if (rule.operator === "not_null") return field + " IS NOT NULL";
    const value = rule.value.replaceAll("'", "''");
    if (!rule.value) throw Error("请输入筛选值");
    if (rule.operator === "contains") return field + " LIKE '%" + value + "%'";
    if (rule.operator === "not_contains") return field + " NOT LIKE '%" + value + "%'";
    if (rule.operator === "starts_with") return field + " LIKE '" + value + "%'";
    if (rule.operator === "ends_with") return field + " LIKE '%" + value + "'";
    if (rule.operator === "equals") return field + " = '" + value + "'";
    if (rule.operator === "not_equals") return field + " <> '" + value + "'";
    if (rule.operator === "greater") return field + " > '" + value + "'";
    if (rule.operator === "greater_eq") return field + " >= '" + value + "'";
    if (rule.operator === "less") return field + " < '" + value + "'";
    return field + " <= '" + value + "'";
  }
  function buildVisualWhere() {
    const active = filterRules.filter((r) => r.enabled);
    if (!active.length) return { condition: "", count: 0 };
    const parts: string[] = [];
    active.forEach((rule, idx) => {
      const clause = ruleClause(rule);
      parts.push(idx === 0 ? clause : rule.logic + " " + clause);
    });
    return { condition: parts.join(" "), count: active.length };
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
      const clause = ruleClause(rule);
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
        const nowStr = new Date().toLocaleTimeString();
        setResults(pages.map((page, i) => ({ page, offset: 0, sql: items[i], write: true })));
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
          setActivePinnedId(null);
        }
        choose(0);
        return;
      }
      for (const statement of items) {
        const mutate = writing && sqlAction(statement).write;
        const page = await query(p, statement, offset, count, mutate, preview ? name : undefined);
        if (kind === "table" && !page.columns.length && metadata)
          page.columns = metadata.fields.rows.map((r) => r[p.engine === "SQLite" ? 1 : 0]!);
        next.push({ page, sql: statement, offset, write: mutate });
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
        setResults((old) => old.map((r, i) => (i === index ? next[0] : r)));
      } else {
        setResults(next);
        choose(0);
        if (editor) {
          setShowMessages(false);
          setShowResultDiff(false);
          setActivePinnedId(null);
        }
      }
      if (!editor && next[0] && !next[0].page.hasMore) {
        setTotalCount(offset + next[0].page.rows.length);
      }
      if (writing) {
        window.dispatchEvent(new CustomEvent("kavro-db-ddl", { detail: scope(p) }));
        await refresh();
      }
    } catch (e) {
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
        setActivePinnedId(null);
        setShowMessages(true);
      }
    } finally {
      wait(false);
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
        if (alive && meta.keys.length) setSqlEditMeta({ table: tbl, keys: meta.keys });
        else if (alive) setSqlEditMeta(undefined);
      })
      .catch(() => {
        if (alive) setSqlEditMeta(undefined);
      });
    return () => {
      alive = false;
    };
  }, [editor, preview, result?.sql, result?.write, p.id, p.database, p.schema]);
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
      {!isRedisKeyView && (editor || design || !page || preview) && (
        <div className="db-tools">
          {editor ? (
            <>
              <SelectField
                label="目标数据库"
                disabled={busy}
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
              {!preview && !design && kind === "table" && (
                <button className="pill" onClick={() => open(p, "design", name)}>
                  <TableProperties size={14} /> 设计表
                </button>
              )}
            </>
          )}
          {busy && <span role="status">处理中…</span>}
        </div>
      )}
      {editor && (
        <Suspense>
          <Sql
            p={p}
            tables={tables}
            queryId={tab.queryId}
            queryName={tab.name}
            seed={tab.seed}
            execute={run}
            onSaved={onQuerySaved}
            onCancel={() => wait(false)}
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
            setResults([{ page, offset: 0, sql: "", write: false }]);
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
      {editor && (results.length > 0 || pinnedResults.length > 0 || execLogs.length > 0) && (
        <div className="db-result-tabs" role="tablist" aria-label="查询输出">
          <button
            type="button"
            role="tab"
            aria-selected={showMessages}
            className={"db-result-tab" + (showMessages ? " active" : "")}
            onClick={() => {
              setActivePinnedId(null);
              setShowResultDiff(false);
              setShowMessages(true);
            }}
          >
            消息 ({execLogs.length})
          </button>
          {results.map((r, i) => {
            const active = !activePinnedId && !showMessages && !showResultDiff && index === i;
            return (
              <div key={i} className={"db-result-tab-wrap" + (active ? " active" : "")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={"db-result-tab" + (active ? " active" : "")}
                  onClick={() => {
                    setActivePinnedId(null);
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
                  className="db-pin-tab-btn"
                  title="钉住此结果快照（再次执行 SQL 不覆盖）"
                  onClick={() => {
                    const id = crypto.randomUUID();
                    const label = `固定 #${pinnedResults.length + 1} (${r.page.rows.length})`;
                    setPinnedResults((prev) => [...prev, { id, label, result: r }]);
                  }}
                >
                  <Pin size={11} />
                </button>
              </div>
            );
          })}
          {pinnedResults.map((pin) => {
            const active = activePinnedId === pin.id && !showMessages && !showResultDiff;
            return (
              <div key={pin.id} className={"db-result-tab-wrap db-pinned-tab" + (active ? " active" : "")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={"db-result-tab" + (active ? " active" : "")}
                  onClick={() => {
                    setShowMessages(false);
                    setShowResultDiff(false);
                    setActivePinnedId(pin.id);
                  }}
                >
                  <Pin size={11} /> {pin.label}
                </button>
                <button
                  type="button"
                  className="db-pin-tab-btn"
                  title="取消钉住并关闭"
                  onClick={() => {
                    setPinnedResults((prev) => prev.filter((x) => x.id !== pin.id));
                    if (activePinnedId === pin.id) setActivePinnedId(null);
                  }}
                >
                  <PinOff size={11} />
                </button>
              </div>
            );
          })}
          {results.length >= 2 && (
            <button
              type="button"
              role="tab"
              aria-selected={showResultDiff}
              className={"db-result-tab" + (showResultDiff ? " active" : "")}
              onClick={() => {
                setActivePinnedId(null);
                setShowMessages(false);
                setShowResultDiff(true);
              }}
            >
              结果 1 vs 2 对比
            </button>
          )}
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
        const explainRisks: { level: "high" | "warn"; text: string }[] = [];
        if (/^\s*EXPLAIN\b/i.test(result.sql) && page.rows.length) {
          const colsLower = page.columns.map((c) => c.toLowerCase());
          const typeIdx = colsLower.indexOf("type");
          const extraIdx = colsLower.indexOf("extra");
          const rowsIdx = colsLower.indexOf("rows");
          const tblIdx = colsLower.indexOf("table");
          for (const r of page.rows) {
            const tblName = tblIdx >= 0 && r[tblIdx] ? `表 ${r[tblIdx]}` : "某步骤";
            if (typeIdx >= 0 && r[typeIdx]?.toUpperCase() === "ALL") {
              explainRisks.push({ level: "high", text: `${tblName} 发生全表扫描 (type=ALL)，建议检查 WHERE/JOIN 索引` });
            }
            if (extraIdx >= 0 && r[extraIdx]) {
              if (/using temporary/i.test(r[extraIdx]!)) {
                explainRisks.push({ level: "warn", text: `${tblName} 使用临时表 (Using temporary)` });
              }
              if (/using filesort/i.test(r[extraIdx]!)) {
                explainRisks.push({ level: "warn", text: `${tblName} 触发文件排序 (Using filesort)，可考虑联合索引` });
              }
            }
            const estRows = rowsIdx >= 0 ? Number(r[rowsIdx]) : 0;
            if (Number.isFinite(estRows) && estRows >= 10000) {
              explainRisks.push({ level: "warn", text: `${tblName} 预估扫描 ${estRows.toLocaleString()} 行` });
            }
          }
        }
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
                <div className="db-filter-panel" role="search" aria-label="表格筛选">
                  {!filterAdvanced ? (
                    <div className="db-filter-rows">
                      {filterRules.map((rule, idx) => {
                        const noVal = NO_VALUE_OPS.has(rule.operator);
                        return (
                          <div className="db-filter-row" key={rule.id}>
                            <label className="db-filter-check">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                aria-label={"启用条件 " + (idx + 1)}
                                onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                              />
                            </label>
                            {idx === 0 ? (
                              <span className="db-filter-logic-tag">WHERE</span>
                            ) : (
                              <div className="db-filter-logic">
                                <SelectField
                                  label="逻辑关系"
                                  value={rule.logic}
                                  change={(v) => updateRule(rule.id, { logic: v as "AND" | "OR" })}
                                  options={[
                                    { value: "AND", label: "AND" },
                                    { value: "OR", label: "OR" },
                                  ]}
                                />
                              </div>
                            )}
                            <SelectField
                              label="筛选字段"
                              value={rule.field}
                              change={(v) => updateRule(rule.id, { field: v })}
                              options={[
                                { value: "", label: "选择字段" },
                                ...filterFields.map((field) => ({ value: field, label: field })),
                              ]}
                            />
                            <SelectField
                              label="筛选运算符"
                              value={rule.operator}
                              change={(v) => updateRule(rule.id, { operator: v as FilterOp })}
                              options={FILTER_OP_OPTIONS}
                            />
                            <input
                              type="search"
                              aria-label="筛选值"
                              value={rule.value}
                              disabled={noVal}
                              placeholder={noVal ? "无需输入" : "输入值，回车筛选"}
                              onChange={(e) => updateRule(rule.id, { value: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  applyFilter();
                                }
                              }}
                            />
                            <IconButton
                              label="删除条件"
                              onClick={() => removeRule(rule.id)}
                            >
                              <Minus size={14} />
                            </IconButton>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="db-filter-row">
                      <span className="db-filter-logic-tag">WHERE</span>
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
                    </div>
                  )}
                  <div className="db-filter-actions">
                    {!filterAdvanced && (
                      <button type="button" className="pill" onClick={addRule}>
                        <Plus size={13} /> 添加条件
                      </button>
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
                      (totalCount != null && !editor && !result.write ? " / 共 " + totalCount + " 条" : "") +
                      " · " +
                      page.elapsedMs +
                      " ms"}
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
          {infoOpen && !editor && !preview && kind === "table" && (
            <aside
              className="db-obj-info-pane"
              style={{ width: infoWidth }}
              aria-label="表对象信息"
            >
              <div
                className="db-obj-info-resize"
                title="拖动调整侧栏宽度"
                onPointerDown={(e) => {
                  const grip = e.currentTarget;
                  const startX = e.clientX;
                  const startW = infoWidth;
                  grip.setPointerCapture(e.pointerId);
                  grip.onpointermove = (ev) => {
                    const next = Math.max(200, Math.min(640, startW + (startX - ev.clientX)));
                    setInfoWidth(next);
                  };
                  grip.onpointerup = (ev) => {
                    grip.onpointermove = null;
                    grip.onpointerup = null;
                    if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId);
                  };
                }}
              />
              <div className="db-obj-info-head">
                <strong title={name}>{name}</strong>
                <IconButton label="关闭对象信息" onClick={() => setInfoOpen(false)}>
                  <X size={13} />
                </IconButton>
              </div>
              <div className="db-obj-info-tabs" role="tablist" aria-label="对象详情视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={infoTab === "info"}
                  className={"db-obj-info-tab" + (infoTab === "info" ? " active" : "")}
                  onClick={() => setInfoTab("info")}
                >
                  信息
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={infoTab === "ddl"}
                  className={"db-obj-info-tab" + (infoTab === "ddl" ? " active" : "")}
                  onClick={() => setInfoTab("ddl")}
                >
                  DDL
                </button>
              </div>
              <div className="db-obj-info-body">
                {infoTab === "info" ? (
                  infoLoading ? (
                    <p className="db-inspector-empty">正在读取表信息…</p>
                  ) : (
                    tableInfo.map(([k, v]) => (
                      <div key={k} className="db-obj-info-row">
                        <span>{k}</span>
                        <strong title={v}>{v}</strong>
                      </div>
                    ))
                  )
                ) : infoDdlLoading ? (
                  <p className="db-inspector-empty">正在读取建表语句…</p>
                ) : (
                  <div className="db-obj-info-ddl-wrap">
                    <div className="db-obj-info-ddl-actions">
                      <button
                        type="button"
                        className="pill"
                        disabled={!infoDdl}
                        onClick={() => {
                          void writeText(infoDdl)
                            .then(() => {
                              setDdlCopied(true);
                              setTimeout(() => setDdlCopied(false), 1200);
                            })
                            .catch((e) => fail(String(e)));
                        }}
                      >
                        {ddlCopied ? "已复制 DDL" : "复制 DDL"}
                      </button>
                    </div>
                    <pre className="db-obj-info-ddl">{renderDdlHighlighted(infoDdl || "-- 暂无建表语句")}</pre>
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
        );
      })()}
      {pending && (() => {
        const isDanger = pending.some((s) => sqlAction(s).danger);
        const needProdGuard = p.colorTag === "prod" && isDanger;
        const guardToken = p.database || "CONFIRM";
        return (
          <Modal
            title={needProdGuard ? "生产环境高危写入确认" : "确认执行写入"}
            dismiss={() => {
              setProdConfirmText("");
              confirm(undefined);
            }}
          >
            <div className="dialog-content">
              <strong>{targetLabel(p)}</strong>
              {pending.length > 1 && (
                <p>
                  {atomic(pending)
                    ? "在同一事务中执行，回滚需要表引擎支持。"
                    : "本批包含非事务语句，将逐条提交，出错前的更改可能保留。"}
                </p>
              )}
              {isDanger && (
                <div className="warning-box">包含删除对象或没有 WHERE 条件的整表操作。</div>
              )}
              <pre className="command-output">{pending.join(";\n")}</pre>
              {needProdGuard && (
                <label className="field">
                  <span>生产库保护：请输入 <code>{guardToken}</code> 以解锁执行</span>
                  <input
                    autoFocus
                    value={prodConfirmText}
                    onChange={(e) => setProdConfirmText(e.target.value)}
                    placeholder={guardToken}
                  />
                </label>
              )}
            </div>
            <footer className="dialog-actions">
              <button
                className="pill"
                data-modal-focus
                onClick={() => {
                  setProdConfirmText("");
                  confirm(undefined);
                }}
              >
                取消
              </button>
              <button
                className="pill danger"
                disabled={needProdGuard && prodConfirmText.trim() !== guardToken}
                onClick={() => {
                  setProdConfirmText("");
                  confirm(undefined);
                  void load(pending, 0, size, true);
                }}
              >
                确认执行
              </button>
            </footer>
          </Modal>
        );
      })()}
    </>
  );
}
