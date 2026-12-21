import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Copy,
  Trash2,
  ChevronRight,
  TableProperties,
  Database,
  Eye,
  Plus,
  Search,
  Table2,
  X,
  Server,
  Braces,
  FileCode2,
  Layers3,
  Folder,
  HelpCircle,
  Upload,
  KeyRound,
} from "lucide-react";
import { createPortal } from "react-dom";
import {
  DatabaseConnect,
  caption,
  initial,
  previewOnly,
  type Profile,
  type Credentials,
} from "./DatabaseConnect";
import { request } from "./data";
import "./styles/database.css";

import { ActionMenu, IconButton, Modal, SelectField } from "./ui";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { query, discover, ident, scope, structure, type Catalog, type Target } from "./dbClient";
import { DbDocument } from "./DbDocument";
import { cleanProfiles, savedKey, ports, driver, recoverProfiles, type SshSessionOption } from "./dbProfiles";
import { updateConfig } from "./settings";
import { dump, download } from "./dbDump";
import { targetLabel } from "./dbClient";
import { buildRedisKeyTree, parseNavicatNcx, type RedisTreeNode } from "./dbExtraUtils";
import {
  deleteSavedQuery,
  listSavedQueries,
  QUERIES_CHANGED_EVENT,
  renameSavedQuery,
  saveQuery,
  type SavedQuery,
} from "./savedQueries";
const CreateTableModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.CreateTableModal })),
);
const RunSqlFileModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.RunSqlFileModal })),
);
const ImportDataModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ImportDataModal })),
);
const FindInDbModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.FindInDbModal })),
);
const ProcesslistModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ProcesslistModal })),
);
const SchemaDiffModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.SchemaDiffModal })),
);
const ObjectInfoModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ObjectInfoModal })),
);
const CopyTableModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.CopyTableModal })),
);
const DataTransferModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.DataTransferModal })),
);
const CreateDatabaseModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.CreateDatabaseModal })),
);
const DataDictionaryModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.DataDictionaryModal })),
);
const TableSpaceModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.TableSpaceModal })),
);
const ShortcutsModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ShortcutsModal })),
);
const ErDiagramModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.ErDiagramModal })),
);
const DataDiffModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.DataDiffModal })),
);
const RedisNewKeyModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.RedisNewKeyModal })),
);
const RedisInfoModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.RedisInfoModal })),
);
const RedisBigKeysModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.RedisBigKeysModal })),
);
const MockDataModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.MockDataModal })),
);
const UserGrantsModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.UserGrantsModal })),
);
const RedisPubSubModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.RedisPubSubModal })),
);
const BackupPresetsModal = lazy(() =>
  import("./DbToolsModal").then((m) => ({ default: m.BackupPresetsModal })),
);
const databaseCategories: Record<string, string[]> = {
  常用: ["MySQL", "PostgreSQL", "SQL Server", "Oracle", "MariaDB"],
  兼容数据库: [
    "TiDB",
    "OceanBase (MySQL)",
    "Aurora MySQL",
    "Aurora PostgreSQL",
    "CockroachDB",
    "YugabyteDB YSQL",
    "PolarDB MySQL",
  ],
  轻量数据库: ["SQLite", "Redis", "Valkey", "KeyDB", "MongoDB"],
  分析与搜索: ["ClickHouse", "Elasticsearch", "OpenSearch"],
};
import { DbIcon } from "./DbIcons";
import { Grid2x2, List, RefreshCw, Pencil, Unplug, Plug, Download, SquareX } from "lucide-react";
function menuIcon(label: string) {
  const Icon =
    (
      {
        新建查询: FileCode2,
        新建数据库: Database,
        新建表: Table2,
        "ER 关系图": Layers3,
        "表数据对比 (Data Diff)": TableProperties,
        "结构对比 (Schema Diff)": Layers3,
        "数据传输 (跨库)": Database,
        "对象信息": Eye,
        "会话监控": Server,
        "Redis 命令": FileCode2,
        "新增 Redis 键": Plus,
        "删除此目录下所有键": Trash2,
        "删除数据库": Trash2,
        打开连接: Plug,
        断开连接: Unplug,
        取消连接: SquareX,
        刷新: RefreshCw,
        编辑连接: Pencil,
        删除连接: Trash2,
        复制名称: Copy,
        删除表: Trash2,
        清空表: Trash2,
        设计表: TableProperties,
        打开数据: Table2,
      } as Record<string, typeof FileCode2>
    )[label] ?? (label.startsWith("清空表") || label.startsWith("删除表") ? Trash2 : label === "复制 DDL" ? FileCode2 : Download);
  return <Icon size={14} />;
}
type Tab = {
  id: string;
  p: Target;
  kind: "query" | "table" | "view" | "design";
  name: string;
  seed?: string;
  queryId?: string;
};
type Menu = { x: number; y: number; items: { label: string; action: () => void }[] };
export function DatabaseWorkspace({
  sidebar,
  sessions,
}: {
  sidebar: HTMLDivElement | null;
  sessions: SshSessionOption[];
}) {
  function load() {
    try {
      return recoverProfiles(JSON.parse(localStorage.getItem(savedKey) ?? "[]"));
    } catch {
      return [];
    }
  }
  const [profiles, setProfiles] = useState<Profile[]>(load);
  const [editing, setEditing] = useState<Profile>();
  const [listMode, list] = useState(false);
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const [databaseCategory, setDatabaseCategory] = useState("全部");
  const [collapsed, collapse] = useState(new Set<string>());
  const [selectedKey, selectKey] = useState("");
  function expand(id: string, open: boolean) {
    collapse((old) => {
      const next = new Set(old);
      if (open) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const [filter, setFilter] = useState("");
  const [treeKindFilter, setTreeKindFilter] = useState<"all" | "table" | "view" | "query">("all");
  const [error, setError] = useState("");
  const [progress, report] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [pending, setPending] = useState(new Set<string>());
  const attempts = useRef(new Map<string, symbol>());
  function cancelAttempt(id: string) {
    attempts.current.delete(id);
    setPending(new Set(attempts.current.keys()));
  }
  const [menu, setMenu] = useState<Menu>();
  const [confirm, setConfirm] = useState<{ message: string; run: () => void }>();
  const [renamingQuery, setRenamingQuery] = useState<{ scopeKey: string; item: SavedQuery; draft: string }>();
  const [toolModal, setToolModal] = useState<
    | { kind: "createTable"; p: Target }
    | { kind: "runSqlFile"; p: Target }
    | { kind: "importData"; p: Target; table: string }
    | { kind: "findInDb"; p: Target; tables: string[] }
    | { kind: "processlist"; p: Target }
    | { kind: "schemaDiff"; p: Target }
    | { kind: "objectInfo"; p: Target; table?: string }
    | { kind: "copyTable"; p: Target; table: string }
    | { kind: "dataTransfer"; p: Target; table: string }
    | { kind: "createDatabase"; p: Target }
    | { kind: "dataDictionary"; p: Target; tables: string[] }
    | { kind: "tableSpace"; p: Target }
    | { kind: "erDiagram"; p: Target; tables: string[] }
    | { kind: "dataDiff"; p: Target; table: string }
    | { kind: "redisNewKey"; p: Target }
    | { kind: "redisInfo"; p: Target }
    | { kind: "redisBigKeys"; p: Target; keys: string[] }
    | { kind: "mockData"; p: Target; table: string }
    | { kind: "userGrants"; p: Target }
    | { kind: "redisPubSub"; p: Target }
    | { kind: "backupPresets"; p: Target }
    | { kind: "redisScan"; p: Target; pattern: string }
    | { kind: "shortcuts" }
    | { kind: "renameTable"; p: Target; table: string; draft: string }
  >();
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [quickJumpQuery, setQuickJumpQuery] = useState("");
  const [quickJumpIdx, setQuickJumpIdx] = useState(0);
  const importQueryScopeRef = useRef<string>("");
  const importQueryRef = useRef<HTMLInputElement>(null);
  const [latencies, setLatencies] = useState<Record<string, number>>({});
  const SESSION_TABS_KEY = "kavro-db-session-tabs-v1";
  const [savedSessionTabs, setSavedSessionTabs] = useState<
    { profileId: string; database: string; schema?: string; kind: Tab["kind"]; name: string; queryId?: string }[]
  >(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SESSION_TABS_KEY) ?? "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [routines, setRoutines] = useState<Record<string, { name: string; kind: "ROUTINE" | "TRIGGER"; body: string }[]>>({});
  const [tableMetaMap, setTableMetaMap] = useState<Record<string, Record<string, { rows?: string; comment?: string }>>>({});
  const tableMetaLoadedRef = useRef(new Set<string>());
  const [redisTtlModal, setRedisTtlModal] = useState<{ p: Target; prefix: string; keys: string[]; ttl: string; err?: string }>();
  const importConnRef = useRef<HTMLInputElement>(null);

  function loadTableMeta(target: Target) {
    const key = scope(target);
    if (tableMetaLoadedRef.current.has(key) || previewOnly(target.engine)) return;
    const eng = driver(target.engine);
    if (eng === "SQLite") return;
    tableMetaLoadedRef.current.add(key);
    const dbEsc = (target.database ?? "").replaceAll("'", "''");
    const schemaEsc = (target.schema || "public").replaceAll("'", "''");
    const metaSql =
      eng === "PostgreSQL"
        ? `SELECT c.relname, c.reltuples::bigint, obj_description(c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '${schemaEsc}' AND c.relkind IN ('r','p','v')`
        : `SELECT TABLE_NAME, TABLE_ROWS, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${dbEsc}'`;
    void query(target, metaSql, 0, 2000, false)
      .then((res) => {
        const map: Record<string, { rows?: string; comment?: string }> = {};
        for (const r of res.rows) {
          if (!r[0]) continue;
          const rowCount = r[1] != null && Number(r[1]) >= 0 ? r[1] : undefined;
          map[r[0]] = { rows: rowCount, comment: r[2] || undefined };
        }
        if (Object.keys(map).length) {
          setTableMetaMap((old) => ({ ...old, [key]: map }));
        }
      })
      .catch(() => {});
  }

  function exportConnections() {
    download(JSON.stringify(profiles, null, 2), "kavro-db-connections.json");
  }
  async function importConnections(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      let imported: Profile[] = [];
      if (file.name.toLowerCase().endsWith(".ncx") || text.trim().startsWith("<")) {
        const parsed = parseNavicatNcx(text);
        imported = parsed.map((c) => ({ ...initial, ...c, id: crypto.randomUUID() }));
      } else {
        const json = JSON.parse(text);
        const arr = Array.isArray(json) ? json : [];
        imported = cleanProfiles(arr).map((c) => ({ ...c, id: crypto.randomUUID() }));
      }
      if (!imported.length) return setError("未在文件中检测到有效连接配置");
      save([...profiles, ...imported]);
      setError("");
    } catch (err) {
      setError("导入连接失败：" + String(err));
    }
  }
  const [, setQueryTick] = useState(0);
  useEffect(() => {
    const bump = () => setQueryTick((n) => n + 1);
    window.addEventListener(QUERIES_CHANGED_EVENT, bump);
    return () => window.removeEventListener(QUERIES_CHANGED_EVENT, bump);
  }, []);
  const [nodes, setNodes] = useState<Record<string, { p: Target; catalog: Catalog }>>({});
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, focus] = useState("");
  const epochs = useRef(new Map<string, number>());
  const dirty = useRef(new Set<string>());
  const activeTab = tabs.find((t) => t.id === active);
  const targets = Object.values(nodes).map((n) => n.p);
  useEffect(() => {
    if (!tabs.length) return;
    const snap = tabs.map((t) => ({
      profileId: t.p.id,
      database: t.p.database,
      schema: t.p.schema,
      kind: t.kind,
      name: t.name,
      queryId: t.queryId,
    }));
    try {
      localStorage.setItem(SESSION_TABS_KEY, JSON.stringify(snap.slice(0, 20)));
      setSavedSessionTabs(snap.slice(0, 20));
    } catch {}
  }, [tabs]);
  function restoreSessionTabs() {
    const restorable = savedSessionTabs.filter((s) =>
      Object.values(nodes).some((n) => n.p.id === s.profileId),
    );
    for (const s of restorable) {
      const match =
        Object.values(nodes).find(
          (n) => n.p.id === s.profileId && n.p.database === s.database && (n.p.schema ?? "") === (s.schema ?? ""),
        )?.p ?? Object.values(nodes).find((n) => n.p.id === s.profileId)?.p;
      if (match) open({ ...match, database: s.database, schema: s.schema }, s.kind, s.name, undefined, s.queryId);
    }
  }
  function context(e: React.MouseEvent, items: Menu["items"]) {
    e.stopPropagation();
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
  }
  function openPicker() {
    setSearch("");
    setPicker(true);
  }
  function save(list: Profile[]) {
    const next = cleanProfiles(list);
    updateConfig({ [savedKey]: next });
    setProfiles(next);
  }
  function closeTabs(remove: Tab[]) {
    remove.forEach((t) => dirty.current.delete(t.id));
    const keep = tabs.filter((t) => !remove.includes(t));
    setTabs(keep);
    if (!keep.some((t) => t.id === active)) focus(keep.at(-1)?.id ?? "");
  }
  function guard(remove: Tab[], run: () => void) {
    if (remove.some((t) => dirty.current.has(t.id)))
      setConfirm({ message: "放弃尚未提交的修改并关闭？", run });
    else run();
  }
  function disconnect(id: string) {
    cancelAttempt(id);
    epochs.current.set(id, (epochs.current.get(id) ?? 0) + 1);
    closeTabs(tabs.filter((t) => t.p.id === id));
    setNodes((old) => Object.fromEntries(Object.entries(old).filter(([, n]) => n.p.id !== id)));
    void request("remote_disconnect", { id }).catch((e) => setError(String(e)));
  }
  function open(p: Target, kind: Tab["kind"] = "query", name = "查询", seed?: string, queryId?: string) {
    const id =
      kind === "query"
        ? queryId
          ? JSON.stringify([scope(p), "query", queryId])
          : crypto.randomUUID()
        : JSON.stringify([scope(p), kind, name]);
    setTabs((old) => (old.some((t) => t.id === id) ? old : [...old, { id, p, kind, name, seed, queryId }]));
    focus(id);
    setError("");
  }
  async function fetchCatalog(p: Target) {
    const generation = epochs.current.get(p.id);
    const catalog = await discover(p);
    if (generation !== epochs.current.get(p.id)) throw Error("连接已关闭");
    setNodes((old) => ({ ...old, [scope(p)]: { p, catalog } }));
    return catalog;
  }
  async function task(run: () => Promise<void>) {
    setError("");
    try {
      await run();
    } catch (e) {
      setError(String(e));
    }
  }
  async function attach(p: Target, current: () => boolean) {
    if (driver(p.engine) === "PostgreSQL") {
      const names = await query(
        p,
        "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname,'CONNECT') ORDER BY datname",
        0,
        1000,
      );
      if (!current()) return;
      const base = { ...p, database: "" };
      setNodes((old) => ({
        ...old,
        [scope(base)]: {
          p: base,
          catalog: { path: p.host, objects: [], databases: names.rows.map(([n]) => n!) },
        },
      }));
      await fetchCatalog(p);
      open(p);
      return;
    }
    if (driver(p.engine) === "Redis") {
      await request("database_document", {
        profile: { ...p, engine: "Redis" },
        object: "",
        action: "command",
        value: "PING",
      });
      if (!current()) return;
      setNodes((old) => ({ ...old, [scope(p)]: { p, catalog: { path: p.host, objects: [] } } }));
      open(p, "view", "Redis 命令");
      try {
        await fetchCatalog(p);
      } catch (e) {
        setError(String(e));
      }
      return;
    }
    const root = ["MySQL", "TiDB", "MariaDB", "MongoDB"].includes(driver(p.engine));
    const base = root
      ? { ...p, database: "", authSource: p.authSource || (p.engine === "MongoDB" ? p.database : "") }
      : p;
    const catalog = await fetchCatalog(base);
    if (root && p.database) await fetchCatalog(p);
    if (!previewOnly(p.engine) && (!catalog.databases || p.database)) open(p);
  }
  async function connect(input: Credentials, action: "test" | "save" | "saveOnly" | "quick") {
    const p = { ...input, id: input.id || crypto.randomUUID() };
    if (p.sshHost && action !== "saveOnly") {
      p.session = sessions.find((s) => s.id === p.sshHost)?.session;
      if (!p.session) throw Error("SSH 资产未连接");
    }
    if (action === "quick" && !p.rememberPassword && p.engine !== "SQLite") {
      setEditing(cleanProfiles([p])[0]);
      return;
    }
    if (action === "quick" && attempts.current.has(p.id)) return;
    const token = Symbol(p.id);
    expand(p.id, true);
    const start = () => {
      attempts.current.set(p.id, token);
      setPending(new Set(attempts.current.keys()));
    };
    const current = () => attempts.current.get(p.id) === token;
    if (action === "quick") start();
    try {
      if (action === "quick" && p.rememberPassword && p.engine !== "SQLite") {
        const secret = await request<string | null>("read_db_credential", {
          profile: p.id,
          background: false,
        });
        if (!current()) return;
        if (!secret) {
          setEditing(cleanProfiles([p])[0]);
          return;
        }
        p.password = secret;
      }
      if (action === "test") {
        if (p.engine === "SQLite" || previewOnly(p.engine)) await discover({ ...p, id: "" });
        else await query({ ...p, id: "" }, "SELECT 1");
        return;
      }
      if (action !== "quick") {
        const [safe] = cleanProfiles([p]);
        if (tabs.some((t) => t.p.id === p.id && dirty.current.has(t.id))) throw Error("请先处理未提交的修改");
        if (p.engine !== "SQLite") {
          if (
            !p.rememberPassword ||
            p.clearStoredPassword ||
            (!p.password && !profiles.find((old) => old.id === p.id)?.rememberPassword)
          ) {
            if (input.id) await request("forget_db_credential", { profile: p.id });
          } else if (p.password) await request("save_db_credential", { profile: p.id, secret: p.password });
        }
        save([safe, ...profiles.filter((old) => old.id !== p.id)]);
        if (input.id) disconnect(p.id);
        setEditing(undefined);
      }
      if (action !== "saveOnly") {
        try {
          if (action !== "quick") start();
          const t0 = performance.now();
          await attach(p, current);
          setLatencies((old) => ({ ...old, [p.id]: Math.max(1, Math.round(performance.now() - t0)) }));
        } catch (e) {
          if (!current()) return;
          setError(String(e));
          setEditing((old) => old ?? cleanProfiles([p])[0]);
          throw e;
        }
      }
    } finally {
      if (current()) cancelAttempt(p.id);
    }
  }
  function dumpMenu(p: Target) {
    if (previewOnly(p.engine)) return [];
    return [false, true].map((data) => ({
      label: data ? "转储 SQL · 结构与数据" : "转储 SQL · 仅结构",
      action: () =>
        setConfirm({
          message:
            targetLabel(p) +
            (data ? " · 转储期间请暂停写入，分批读取不提供一致性快照。" : " · 导出表及视图结构"),
          run: () =>
            void task(async () => {
              try {
                await dump(p, data, report);
              } finally {
                report("");
              }
            }),
        }),
    }));
  }
  function profileMenu(p: Profile, online: boolean, extraItems: Menu["items"] = []) {
    const remove = async () => {
      disconnect(p.id);
      save(profiles.filter((v) => v.id !== p.id));
      if (p.engine !== "SQLite" && p.rememberPassword) {
        try {
          await request("forget_db_credential", { profile: p.id });
        } catch {
          setError("连接已删除，系统钥匙串中的密码未能清除");
        }
      }
    };
    return [
      {
        label: pending.has(p.id) ? "取消连接" : online ? "断开连接" : "打开连接",
        action: () =>
          online || pending.has(p.id)
            ? guard(
                tabs.filter((t) => t.p.id === p.id),
                () => disconnect(p.id),
              )
            : void task(() => connect({ ...p, password: "" }, "quick")),
      },
      ...extraItems,
      {
        label: "编辑连接",
        action: () => {
          if (pending.has(p.id)) disconnect(p.id);
          setEditing(p);
        },
      },
      {
        label: "删除连接",
        danger: true,
        icon: <Trash2 size={14} />,
        action: () =>
          setConfirm({
            message: "删除连接 " + caption(p) + "、已保存密码及未提交修改？",
            run: () => void task(remove),
          }),
      },
    ];
  }
  useEffect(() => {
    const restore = () => {
      if (dirty.current.size) {
        setError("同步配置已更新，当前连接有未提交修改，请处理后重新打开工作区");
        return;
      }
      setProfiles(load());
      setEditing(undefined);
      setMenu(undefined);
      setConfirm(undefined);
      for (const id of new Set(Object.values(nodes).map((n) => n.p.id))) {
        epochs.current.set(id, (epochs.current.get(id) ?? 0) + 1);
        void request("remote_disconnect", { id }).catch((e) => setError(String(e)));
      }
      setTabs([]);
      setNodes({});
      dirty.current.clear();
      focus("");
    };
    window.addEventListener("kavro-config-restored", restore);
    return () => window.removeEventListener("kavro-config-restored", restore);
  }, [nodes]);
  const [hits, setHits] = useState<{ p: Target; name: string; kind: "table" | "view" }[]>([]);
  const [searchStatus, status] = useState("");
  const online = profiles.map((p) => nodes[scope({ ...p, database: "" })] ?? nodes[scope(p)]).filter(Boolean);
  const signature = JSON.stringify(
    online.map((n) => [scope(n.p), epochs.current.get(n.p.id), n.catalog.databases, n.catalog.schemas]),
  );
  useEffect(() => {
    const text = filter.trim().toLowerCase();
    setHits([]);
    status("");
    if (!text) return;
    let cancelled = false,
      errors = 0;
    const timer = window.setTimeout(async () => {
      status("搜索中…");
      const queue = online.map((n) => n.p);
      const seen = new Set<string>();
      async function worker() {
        while (queue.length && !cancelled) {
          const p = queue.shift()!;
          if (seen.has(scope(p))) continue;
          seen.add(scope(p));
          try {
            const catalog = nodes[scope(p)]?.catalog ?? (await discover(p));
            if (cancelled) return;
            const matches = catalog.objects.filter(
              (o) =>
                o.name.toLowerCase().includes(text) ||
                [p.database, p.schema].some((s) => s?.toLowerCase().includes(text)),
            );
            if (matches.length) setHits((old) => old.concat(matches.map((o) => ({name:o.name,kind:o.kind==="view"?"view" as const:"table" as const,p}))));
            const children = [
              ...(catalog.databases ?? []).map((database) => ({ ...p, database })),
              ...(catalog.schemas ?? []).map((schema) => ({ ...p, schema })),
            ];
            queue.push(...children);
          } catch {
            errors++;
          }
        }
      }
      await Promise.all([worker(), worker()]);
      if (!cancelled) status(errors ? errors + " 个目录读取失败" : "");
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signature, filter]);
  function branch(p: Target, catalog: Catalog) {
    const match = (name: string) => name.toLowerCase().includes(filter.trim().toLowerCase());
    const actions: Menu["items"] = [
      {
        label: "刷新",
        action: () =>
          void task(async () => {
            await fetchCatalog(p);
          }),
      },
    ];
    if (!previewOnly(p.engine)) {
      actions.unshift(
        { label: "新建查询", action: () => open(p) },
        { label: "新建表", action: () => setToolModal({ kind: "createTable", p }) },
        { label: "运行 SQL 文件", action: () => setToolModal({ kind: "runSqlFile", p }) },
        {
          label: "在数据库中查找",
          action: () =>
            setToolModal({
              kind: "findInDb",
              p,
              tables: catalog.objects.filter((o) => o.kind === "table").map((o) => o.name),
            }),
        },
      );
      if (p.engine !== "SQLite") {
        actions.push(
          {
            label: "ER 关系图",
            action: () =>
              setToolModal({
                kind: "erDiagram",
                p,
                tables: catalog.objects.filter((o) => o.kind === "table").map((o) => o.name),
              }),
          },
          { label: "结构对比 (Schema Diff)", action: () => setToolModal({ kind: "schemaDiff", p }) },
          {
            label: "导出数据字典",
            action: () =>
              setToolModal({
                kind: "dataDictionary",
                p,
                tables: catalog.objects.filter((o) => o.kind === "table").map((o) => o.name),
              }),
          },
          { label: "库表空间排行", action: () => setToolModal({ kind: "tableSpace", p }) },
          { label: "对象信息", action: () => setToolModal({ kind: "objectInfo", p }) },
          { label: "会话监控", action: () => setToolModal({ kind: "processlist", p }) },
        );
      }
    }
    return (
      <>
        {catalog.schemas?.map((schema) => {
          const target = { ...p, schema },
            loaded = nodes[scope(target)];
          return (
            <details
              data-current={activeTab && scope(activeTab.p) === scope(target)}
              key={schema}
              onToggle={(e) => {
                if (e.currentTarget.open && !loaded)
                  void task(async () => {
                    await fetchCatalog(target);
                  });
              }}
            >
              <summary
                onContextMenu={(e) =>
                  context(e, [
                    { label: "新建查询", action: () => open(target) },
                    {
                      label: "刷新",
                      action: () =>
                        void task(async () => {
                          await fetchCatalog(target);
                        }),
                    },
                    ...dumpMenu(target),
                  ])
                }
              >
                <Layers3 size={14} />
                {schema}
              </summary>
              {loaded && branch(target, loaded.catalog)}
            </details>
          );
        })}
        {catalog.databases?.map((name) => {
          const db = { ...p, database: name },
            loaded = nodes[scope(db)];
          if (!match(name) && !loaded) return null;
          return (
            <details
              data-current={activeTab?.p.id === db.id && activeTab.p.database === db.database}
              key={scope(db)}
              onToggle={(e) => {
                if (e.currentTarget.open && !loaded)
                  void task(async () => {
                    await fetchCatalog(db);
                  });
              }}
            >
              <summary
                onContextMenu={(e) =>
                  context(e, [
                    {
                      label: "刷新",
                      action: () =>
                        void task(async () => {
                          await fetchCatalog(db);
                        }),
                    },
                    ...(!previewOnly(db.engine)
                      ? [
                          { label: "新建查询", action: () => open(db) },
                          { label: "新建表", action: () => setToolModal({ kind: "createTable", p: db }) },
                          { label: "运行 SQL 文件", action: () => setToolModal({ kind: "runSqlFile", p: db }) },
                          {
                            label: "在数据库中查找",
                            action: () =>
                              void task(async () => {
                                const cat = nodes[scope(db)]?.catalog ?? (await fetchCatalog(db));
                                setToolModal({
                                  kind: "findInDb",
                                  p: db,
                                  tables: cat.objects.filter((o) => o.kind === "table").map((o) => o.name),
                                });
                              }),
                          },
                          ...(db.engine !== "SQLite"
                            ? [
                                {
                                  label: "ER 关系图",
                                  action: () =>
                                    void task(async () => {
                                      const cat = nodes[scope(db)]?.catalog ?? (await fetchCatalog(db));
                                      setToolModal({
                                        kind: "erDiagram",
                                        p: db,
                                        tables: cat.objects.filter((o) => o.kind === "table").map((o) => o.name),
                                      });
                                    }),
                                },
                                { label: "结构对比 (Schema Diff)", action: () => setToolModal({ kind: "schemaDiff", p: db }) },
                                {
                                  label: "导出数据字典",
                                  action: () =>
                                    void task(async () => {
                                      const cat = nodes[scope(db)]?.catalog ?? (await fetchCatalog(db));
                                      setToolModal({
                                        kind: "dataDictionary",
                                        p: db,
                                        tables: cat.objects.filter((o) => o.kind === "table").map((o) => o.name),
                                      });
                                    }),
                                },
                                { label: "库表空间排行", action: () => setToolModal({ kind: "tableSpace", p: db }) },
                                { label: "对象信息", action: () => setToolModal({ kind: "objectInfo", p: db }) },
                                { label: "会话监控", action: () => setToolModal({ kind: "processlist", p: db }) },
                                {
                                  label: "删除数据库",
                                  action: () =>
                                    open(db, "query", "删除数据库 · " + name, "DROP DATABASE " + ident({ ...db, schema: undefined }, name)),
                                },
                              ]
                            : []),
                          ...dumpMenu(db),
                        ]
                      : []),
                  ])
                }
              >
                <Database size={14} />
                {name}
              </summary>
              {loaded && branch(db, loaded.catalog)}
            </details>
          );
        })}
        {["table", "view"].map((kind) => {
          if (treeKindFilter !== "all" && treeKindFilter !== kind) return null;
          const items = catalog.objects.filter((o) => o.kind === kind && match(o.name));
          if (!items.length) return null;
          const isRedisKeys = driver(p.engine) === "Redis" && kind === "table";
          const renderRedisBranch = (node: RedisTreeNode) => (
            <>
              {node.folders.map((folder) => (
                <details
                  key={"rk:" + folder.fullPrefix}
                  className="db-redis-folder"
                  open={Boolean(filter.trim())}
                >
                  <summary
                    title={folder.fullPrefix}
                    onContextMenu={(e) =>
                      context(e, [
                        {
                          label: "复制前缀",
                          action: () => void writeText(folder.fullPrefix + ":*").catch((err) => setError(String(err))),
                        },
                        {
                          label: "导出此目录下键 (JSON)",
                          action: () => {
                            const collectKeys = (n: RedisTreeNode): string[] => [
                              ...n.keys.map((k) => k.name),
                              ...n.folders.flatMap(collectKeys),
                            ];
                            const allKeys = collectKeys(folder);
                            download(
                              JSON.stringify({ prefix: folder.fullPrefix, count: allKeys.length, keys: allKeys }, null, 2),
                              `redis_${folder.segment}_keys.json`,
                            );
                          },
                        },
                        {
                          label: `批量设置 TTL (${folder.totalCount} 个键)`,
                          action: () => {
                            const collectKeys = (n: RedisTreeNode): string[] => [
                              ...n.keys.map((k) => k.name),
                              ...n.folders.flatMap(collectKeys),
                            ];
                            const allKeys = collectKeys(folder);
                            setRedisTtlModal({ p, prefix: folder.fullPrefix, keys: allKeys, ttl: "3600" });
                          },
                        },
                        {
                          label: `删除此目录下所有键 (${folder.totalCount} 个键)`,
                          action: () => {
                            const collectKeys = (n: RedisTreeNode): string[] => [
                              ...n.keys.map((k) => k.name),
                              ...n.folders.flatMap(collectKeys),
                            ];
                            const allKeys = collectKeys(folder);
                            setConfirm({
                              message: `确认删除前缀 ${folder.fullPrefix}:* 下的全部 ${allKeys.length} 个 Redis 键？`,
                              run: () =>
                                void task(async () => {
                                  const { wire } = await import("./dbClient");
                                  for (const k of allKeys) {
                                    const q = '"' + k.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
                                    await request("database_document", {
                                      profile: wire(p),
                                      object: k,
                                      action: "command",
                                      value: "DEL " + q,
                                    });
                                  }
                                  await fetchCatalog(p);
                                }),
                            });
                          },
                        },
                        ...actions,
                      ])
                    }
                  >
                    <Folder size={14} className="db-redis-folder-icon" />
                    <span className="db-redis-folder-name">{folder.segment}</span>
                    <small className="db-redis-count">({folder.totalCount})</small>
                  </summary>
                  {renderRedisBranch(folder)}
                </details>
              ))}
              {node.keys.map(({ name, label }) => {
                const show = () => open(p, "table", name);
                return (
                  <div
                    key={name}
                    data-selected={selectedKey === JSON.stringify([scope(p), kind, name])}
                    data-active={activeTab && scope(activeTab.p) === scope(p) && activeTab.name === name}
                  >
                    <button
                      title={name}
                      onClick={() => selectKey(JSON.stringify([scope(p), kind, name]))}
                      onFocus={() => selectKey(JSON.stringify([scope(p), kind, name]))}
                      onDoubleClick={show}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") show();
                      }}
                      onContextMenu={(e) =>
                        context(e, [
                          { label: "打开数据", action: show },
                          {
                            label: "复制名称",
                            action: () => void writeText(name).catch((e) => setError(String(e))),
                          },
                          ...actions,
                        ])
                      }
                    >
                      <KeyRound size={13} className="db-redis-key-icon" />
                      <span>{label}</span>
                    </button>
                  </div>
                );
              })}
            </>
          );
          return (
            <details key={kind} open>
              <summary className={isRedisKeys ? "db-query-folder" : undefined} onContextMenu={(e) => context(e, actions)}>
                <span>
                  {kind === "view"
                    ? "视图"
                    : driver(p.engine) === "Redis"
                      ? "键"
                      : p.engine === "MongoDB"
                        ? "集合"
                        : "表"}{" "}
                  ({items.length})
                </span>
                {isRedisKeys && (
                  <span className="db-redis-tree-tools" onClick={(e) => e.stopPropagation()}>
                    <div className="db-redis-db-picker">
                      <SelectField
                        label="切换 Redis DB"
                        value={p.database || "0"}
                        change={(nextDb) => {
                          const nextTarget = { ...p, database: nextDb };
                          void task(async () => {
                            const cat = await discover(nextTarget);
                            setNodes((old) => {
                              const copy = { ...old };
                              delete copy[scope(p)];
                              copy[scope(nextTarget)] = { p: nextTarget, catalog: cat };
                              return copy;
                            });
                          });
                        }}
                        options={Array.from({ length: 16 }, (_, i) => ({
                          value: String(i),
                          label: "db" + i,
                        }))}
                      />
                    </div>
                    <button
                      type="button"
                      className="icon db-folder-add"
                      aria-label="新增 Redis 键"
                      title="新增 Redis 键"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setToolModal({ kind: "redisNewKey", p });
                      }}
                    >
                      <Plus size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon db-folder-add"
                      aria-label="Redis 命令"
                      title="打开 Redis 命令控制台"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        open(p, "view", "Redis 命令");
                      }}
                    >
                      <FileCode2 size={13} />
                    </button>
                  </span>
                )}
              </summary>
              {isRedisKeys
                ? renderRedisBranch(buildRedisKeyTree(items.map((o) => o.name)))
                : items.map(({ name }) => {
                const show = () => open(p, kind === "view" ? "view" : "table", name);
                const meta = tableMetaMap[scope(p)]?.[name];
                const tip = meta
                  ? `${name}${meta.comment ? " · " + meta.comment : ""}${meta.rows != null ? ` (约 ${meta.rows} 行)` : ""}`
                  : name;
                return (
                  <div
                    key={name}
                    data-selected={selectedKey === JSON.stringify([scope(p), kind, name])}
                    data-active={activeTab && scope(activeTab.p) === scope(p) && activeTab.name === name}
                    onMouseEnter={() => {
                      if (kind === "table") loadTableMeta(p);
                    }}
                  >
                    <button
                      title={tip}
                      onClick={() => selectKey(JSON.stringify([scope(p), kind, name]))}
                      onFocus={() => selectKey(JSON.stringify([scope(p), kind, name]))}
                      onDoubleClick={show}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") show();
                      }}
                      onContextMenu={(e) =>
                        context(e, [
                          { label: "打开数据", action: show },
                          {
                            label: "复制名称",
                            action: () => void writeText(name).catch((e) => setError(String(e))),
                          },
                          ...(!previewOnly(p.engine) && kind === "table"
                            ? [
                                { label: "设计表", action: () => open(p, "design", name) },
                                {
                                  label: "对象信息",
                                  action: () => setToolModal({ kind: "objectInfo", p, table: name }),
                                },
                                {
                                  label: "导入数据 (CSV/JSON)",
                                  action: () => setToolModal({ kind: "importData", p, table: name }),
                                },
                                {
                                  label: "复制表",
                                  action: () => setToolModal({ kind: "copyTable", p, table: name }),
                                },
                                {
                                  label: "数据传输 (跨库)",
                                  action: () => setToolModal({ kind: "dataTransfer", p, table: name }),
                                },
                                {
                                  label: "表数据对比 (Data Diff)",
                                  action: () => setToolModal({ kind: "dataDiff", p, table: name }),
                                },
                                {
                                  label: "生成测试数据 (Mock)",
                                  action: () => setToolModal({ kind: "mockData", p, table: name }),
                                },
                                {
                                  label: "重命名表",
                                  action: () =>
                                    setToolModal({ kind: "renameTable", p, table: name, draft: name }),
                                },
                                {
                                  label: "截断表 (TRUNCATE) · " + name,
                                  action: () =>
                                    open(
                                      p,
                                      "query",
                                      "截断表 · " + name,
                                      (p.engine === "SQLite" ? "DELETE FROM " : "TRUNCATE TABLE ") + ident(p, name),
                                    ),
                                },
                                {
                                  label: "清空表 · " + name,
                                  action: () =>
                                    open(p, "query", "清空表 · " + name, "DELETE FROM " + ident(p, name)),
                                },
                                {
                                  label: "删除表 · " + name,
                                  action: () =>
                                    open(p, "query", "删除表 · " + name, "DROP TABLE " + ident(p, name)),
                                },
                                {
                                  label: "复制 DDL",
                                  action: () =>
                                    void structure(p, name)
                                      .then((result) => writeText(result.ddl))
                                      .catch((e) => setError(String(e))),
                                },
                              ]
                            : []),
                          ...actions,
                        ])
                      }
                    >
                      {kind === "view" ? <Eye size={14} /> : <Table2 size={14} />}
                      <span>{name}</span>
                    </button>
                  </div>
                );
              })}
            </details>
          );
        })}
        {!previewOnly(p.engine) &&
          (treeKindFilter === "all" || treeKindFilter === "query") &&
          !catalog.databases?.length &&
          !catalog.schemas?.length && (() => {
          const scopeKey = scope(p);
          const savedQueries = listSavedQueries(scopeKey).filter((q) => match(q.name));
          return (
            <details key="queries" open={savedQueries.length > 0}>
              <summary
                onContextMenu={(e) =>
                  context(e, [
                    { label: "新建查询", action: () => open(p) },
                    {
                      label: "导出已保存查询 (JSON)",
                      action: () =>
                        download(
                          JSON.stringify(listSavedQueries(scopeKey), null, 2),
                          `${p.database || caption(p)}_queries.json`,
                        ),
                    },
                    {
                      label: "导入查询 (JSON / SQL)",
                      action: () => {
                        importQueryScopeRef.current = scopeKey;
                        importQueryRef.current?.click();
                      },
                    },
                    ...actions,
                  ])
                }
              >
                查询 ({savedQueries.length})
              </summary>
              {savedQueries.map((q) => {
                const openSaved = () => open(p, "query", q.name, q.sql, q.id);
                return (
                  <div
                    key={q.id}
                    data-selected={selectedKey === JSON.stringify([scopeKey, "query", q.id])}
                    data-active={activeTab && activeTab.queryId === q.id}
                  >
                    <button
                      title={q.name}
                      onClick={() => selectKey(JSON.stringify([scopeKey, "query", q.id]))}
                      onFocus={() => selectKey(JSON.stringify([scopeKey, "query", q.id]))}
                      onDoubleClick={openSaved}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") openSaved();
                      }}
                      onContextMenu={(e) =>
                        context(e, [
                          { label: "打开查询", action: openSaved },
                          {
                            label: "重命名",
                            action: () => setRenamingQuery({ scopeKey, item: q, draft: q.name }),
                          },
                          {
                            label: "删除查询",
                            action: () => {
                              deleteSavedQuery(scopeKey, q.id);
                              setTabs((old) =>
                                old.map((t) => (t.queryId === q.id ? { ...t, queryId: undefined } : t)),
                              );
                            },
                          },
                        ])
                      }
                    >
                      <FileCode2 size={14} />
                      <span>{q.name}</span>
                    </button>
                  </div>
                );
              })}
            </details>
          );
        })()}
        {!previewOnly(p.engine) &&
          p.engine !== "SQLite" &&
          !catalog.databases?.length &&
          !catalog.schemas?.length && (() => {
            const sk = scope(p);
            const list = routines[sk];
            async function loadRoutines() {
              if (list) return;
              const eng = driver(p.engine);
              const collected: { name: string; kind: "ROUTINE" | "TRIGGER"; body: string }[] = [];
              try {
                if (eng === "PostgreSQL") {
                  const sc = (p.schema || "public").replaceAll("'", "''");
                  const rRes = await query(
                    p,
                    `SELECT routine_name, routine_definition FROM information_schema.routines WHERE specific_schema = '${sc}' ORDER BY routine_name`,
                    0,
                    200,
                    false,
                  );
                  rRes.rows.forEach((r) => {
                    if (r[0]) collected.push({ name: r[0], kind: "ROUTINE", body: r[1] || `-- ${r[0]}` });
                  });
                  const tRes = await query(
                    p,
                    `SELECT trigger_name, action_statement FROM information_schema.triggers WHERE trigger_schema = '${sc}' ORDER BY trigger_name`,
                    0,
                    200,
                    false,
                  );
                  tRes.rows.forEach((r) => {
                    if (r[0]) collected.push({ name: r[0], kind: "TRIGGER", body: r[1] || `-- ${r[0]}` });
                  });
                } else if (p.database) {
                  const dbEsc = p.database.replaceAll("'", "''");
                  const rRes = await query(
                    p,
                    `SELECT ROUTINE_NAME, ROUTINE_DEFINITION FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = '${dbEsc}' ORDER BY ROUTINE_NAME`,
                    0,
                    200,
                    false,
                  );
                  rRes.rows.forEach((r) => {
                    if (r[0]) collected.push({ name: r[0], kind: "ROUTINE", body: r[1] || `-- ${r[0]}` });
                  });
                  const tRes = await query(
                    p,
                    `SELECT TRIGGER_NAME, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${dbEsc}' ORDER BY TRIGGER_NAME`,
                    0,
                    200,
                    false,
                  );
                  tRes.rows.forEach((r) => {
                    if (r[0]) collected.push({ name: r[0], kind: "TRIGGER", body: r[1] || `-- ${r[0]}` });
                  });
                }
              } catch {
                // ignore permission errors
              }
              setRoutines((old) => ({ ...old, [sk]: collected }));
            }
            return (
              <details
                key="routines"
                onToggle={(e) => {
                  if (e.currentTarget.open) void loadRoutines();
                }}
              >
                <summary>函数与触发器{list ? ` (${list.length})` : ""}</summary>
                {list ? (
                  list.length ? (
                    list.map((item) => (
                      <div key={item.kind + ":" + item.name}>
                        <button
                          title={item.name}
                          onDoubleClick={() => open(p, "query", item.name, item.body)}
                        >
                          <Braces size={13} />
                          <span>{item.name}</span>
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="db-tree-empty">暂无函数或触发器</div>
                  )
                ) : (
                  <div className="db-tree-empty">加载中…</div>
                )}
              </details>
            );
          })()}
        {driver(p.engine) === "Redis" && !catalog.objects.length && (
          <div className="db-tree-empty">
            当前 db{p.database || "0"} 暂无键 ·{" "}
            <button type="button" className="db-count-btn" onClick={() => setToolModal({ kind: "redisNewKey", p })}>
              新增键
            </button>{" "}
            <button type="button" className="db-count-btn" onClick={() => open(p, "view", "Redis 命令")}>
              命令行
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <section
      className="db-workspace"
      aria-label="数据库工作区"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
          e.preventDefault();
          setQuickJumpQuery("");
          setQuickJumpIdx(0);
          setQuickJumpOpen((v) => !v);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q" && activeTab && !previewOnly(activeTab.p.engine)) {
          e.preventDefault();
          open(activeTab.p);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w" && activeTab) {
          e.preventDefault();
          guard([activeTab], () => closeTabs([activeTab]));
        }
      }}
    >
      {sidebar &&
        createPortal(
          <aside onContextMenu={(e) => context(e, [{ label: "新建连接", action: openPicker }])}>
            <header>
              <Database size={16} />
              <strong>数据库</strong>
              <input
                ref={importConnRef}
                type="file"
                accept=".json,.ncx,.xml"
                hidden
                onChange={(e) => void importConnections(e)}
              />
              <input
                ref={importQueryRef}
                type="file"
                accept=".json,.sql"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  const sk = importQueryScopeRef.current;
                  if (!file || !sk) return;
                  try {
                    const text = await file.text();
                    if (file.name.toLowerCase().endsWith(".json")) {
                      const arr = JSON.parse(text);
                      if (Array.isArray(arr)) {
                        for (const item of arr) {
                          if (item && typeof item.sql === "string") {
                            saveQuery(sk, { name: typeof item.name === "string" ? item.name : undefined, sql: item.sql });
                          }
                        }
                      }
                    } else {
                      saveQuery(sk, { name: file.name.replace(/\.sql$/i, ""), sql: text });
                    }
                  } catch (err) {
                    setError("导入查询失败：" + String(err));
                  }
                }}
              />
              <IconButton label="导入连接 (JSON / Navicat .ncx)" onClick={() => importConnRef.current?.click()}>
                <Upload size={14} />
              </IconButton>
              <IconButton label="导出连接配置" disabled={!profiles.length} onClick={exportConnections}>
                <Download size={14} />
              </IconButton>
              <IconButton label="快捷键速查" onClick={() => setToolModal({ kind: "shortcuts" })}>
                <HelpCircle size={14} />
              </IconButton>
              <IconButton label="新建连接" onClick={openPicker}>
                <Plus size={16} />
              </IconButton>
            </header>
            <label>
              <Search size={14} />
              <input
                type="search"
                value={filter}
                aria-label="筛选对象"
                placeholder="筛选对象"
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <div className="db-filter-pills" role="group" aria-label="对象类型筛选">
              {(
                [
                  ["all", "全部"],
                  ["table", "表"],
                  ["view", "视图"],
                  ["query", "查询"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={treeKindFilter === k ? "active" : ""}
                  onClick={() => setTreeKindFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
            {filter.trim() && (hits.length > 0 || !!searchStatus) && (
              <div className="db-tree db-hits" style={{flex:hits.length?"1":"0 0 auto"}}>
                {searchStatus && <small role="status">{searchStatus}</small>}
                {hits.map(({ p, name, kind }) => {
                  const key = JSON.stringify([scope(p), kind, name]);
                  return (
                    <div key={key} data-selected={selectedKey === key}>
                      <button
                        title={targetLabel(p)}
                        onClick={() => selectKey(key)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") open(p, kind, name);
                        }}
                        onDoubleClick={() => open(p, kind, name)}
                      >
                        {kind === "view" ? <Eye size={14} /> : <Table2 size={14} />}
                        <span>
                          {name}
                          <small>{[caption(p), p.database, p.schema].filter(Boolean).join(" / ")}</small>
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="db-tree" hidden={!!filter.trim() && hits.length > 0}>
              {(() => {
                const renderProfile = (p: Profile) => {
                  const node =
                    Object.values(nodes).find((n) => n.p.id === p.id && (!n.p.database || driver(p.engine) === "Redis")) ??
                    nodes[scope({ ...p, database: "" })] ??
                    nodes[scope(p)];
                  const extraTop: Menu["items"] = [];
                  if (node) {
                    if (!previewOnly(p.engine)) {
                      extraTop.push({ label: "新建查询", action: () => open(node.p) });
                      if (p.engine !== "SQLite") {
                        extraTop.push(
                          { label: "新建数据库", action: () => setToolModal({ kind: "createDatabase", p: node.p }) },
                          { label: "用户与权限", action: () => setToolModal({ kind: "userGrants", p: node.p }) },
                          { label: "快捷备份预设", action: () => setToolModal({ kind: "backupPresets", p: node.p }) },
                        );
                      }
                    }
                    if (driver(p.engine) === "Redis") {
                      extraTop.push(
                        { label: "新增 Redis 键", action: () => setToolModal({ kind: "redisNewKey", p: node.p }) },
                        { label: "按通配符 SCAN 扫描", action: () => setToolModal({ kind: "redisScan", p: node.p, pattern: "*" }) },
                        { label: "Redis 命令", action: () => open(node.p, "view", "Redis 命令") },
                        { label: "Redis Pub/Sub", action: () => setToolModal({ kind: "redisPubSub", p: node.p }) },
                        { label: "Redis 服务器信息", action: () => setToolModal({ kind: "redisInfo", p: node.p }) },
                        {
                          label: "Redis BigKeys 扫描",
                          action: () =>
                            setToolModal({
                              kind: "redisBigKeys",
                              p: node.p,
                              keys: node.catalog.objects.map((o) => o.name),
                            }),
                        },
                      );
                    }
                    if (p.engine === "SQLite") {
                      extraTop.push(
                        { label: "VACUUM (压缩空间)", action: () => open(node.p, "query", "VACUUM", "VACUUM;") },
                        {
                          label: "完整性检查",
                          action: () => open(node.p, "query", "完整性检查", "PRAGMA integrity_check;"),
                        },
                        ...dumpMenu(node.p),
                      );
                    }
                  }
                  const items = profileMenu(p, !!node, extraTop);
                  const expanded = !!node && !collapsed.has(p.id);
                  const toggle = () => {
                    selectKey(p.id);
                    if (node) expand(p.id, !expanded);
                    else if (!pending.has(p.id)) void task(() => connect({ ...p, password: "" }, "quick"));
                  };
                  return (
                    <details key={p.id} open={expanded} className="db-instance">
                      <summary
                        data-selected={selectedKey === p.id}
                        aria-expanded={expanded}
                        onClick={(e) => {
                          e.preventDefault();
                          selectKey(p.id);
                          if (e.detail === 0) toggle();
                        }}
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          toggle();
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === "ArrowRight" && !expanded) || (e.key === "ArrowLeft" && expanded)) {
                            e.preventDefault();
                            toggle();
                          }
                        }}
                        onContextMenu={(e) => context(e, items)}
                        title={caption(p)}
                      >
                        <button
                          className="db-disclosure"
                          aria-label={expanded ? "折叠连接" : "展开连接"}
                          disabled={pending.has(p.id)}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            toggle();
                          }}
                        >
                          <ChevronRight size={14} />
                        </button>
                        <span data-online={!!node}>
                          <DbIcon engine={p.engine} size={18} />
                        </span>
                        <span className="db-instance-name">{caption(p)}</span>
                        {node && latencies[p.id] != null && (
                          <small className="db-rtt-badge" title="连接耗时">{latencies[p.id]}ms</small>
                        )}
                        {p.colorTag && <span className="db-color-dot" data-tag={p.colorTag} title={p.colorTag} />}
                        {pending.has(p.id) && <small role="status">连接中…</small>}
                      </summary>
                      {node && branch(node.p, node.catalog)}
                    </details>
                  );
                };
                const ungrouped = profiles.filter((p) => !p.group?.trim());
                const groupMap = new Map<string, Profile[]>();
                profiles.forEach((p) => {
                  const g = p.group?.trim();
                  if (g) (groupMap.get(g) ?? (groupMap.set(g, []), groupMap.get(g)!)).push(p);
                });
                return (
                  <>
                    {Array.from(groupMap.entries()).map(([groupName, list]) => (
                      <details key={"grp:" + groupName} open className="db-group-folder">
                        <summary>
                          <Folder size={13} />
                          <span>{groupName} ({list.length})</span>
                        </summary>
                        {list.map(renderProfile)}
                      </details>
                    ))}
                    {ungrouped.map(renderProfile)}
                  </>
                );
              })()}
            </div>
          </aside>,
          sidebar,
        )}
      <ActionMenu
        label="对象操作"
        contextOnly
        context={menu}
        items={(menu?.items ?? []).map((item) => ({
          ...item,
          icon: menuIcon(item.label),
          danger: /^(删除|清空)/.test(item.label),
          separated: /^(删除连接|编辑连接|清空表|删除表)/.test(item.label),
        }))}
        onDismiss={() => setMenu(undefined)}
      />
      {progress && <output role="status">正在转储 · {progress}</output>}
      {error && (
        <output className="warning-box" role="alert">
          {error}
          <IconButton label="关闭错误" onClick={() => setError("")}>
            <X size={14} />
          </IconButton>
        </output>
      )}
      {confirm && (
        <Modal title="确认操作" dismiss={() => setConfirm(undefined)}>
          <div className="dialog-content">{confirm.message}</div>
          <footer className="dialog-actions">
            <button className="pill" data-modal-focus onClick={() => setConfirm(undefined)}>
              取消
            </button>
            <button
              className="pill danger"
              onClick={() => {
                setConfirm(undefined);
                confirm.run();
              }}
            >
              确定
            </button>
          </footer>
        </Modal>
      )}
      {editing && (
        <DatabaseConnect
          key={editing.id}
          back={
            editing.id
              ? undefined
              : () => {
                  setEditing(undefined);
                  setPicker(true);
                }
          }
          profile={editing}
          sessions={sessions}
          busy={formBusy}
          connect={async (p, a) => {
            setFormBusy(true);
            try {
              await connect(p, a);
            } finally {
              setFormBusy(false);
            }
          }}
          cancel={() => setEditing(undefined)}
        />
      )}
      {picker && (
        <Modal title="新建连接" dismiss={() => setPicker(false)}>
          <div className="db-picker">
            <div className="db-picker-toolbar">
              <button aria-label="宫格" title="宫格" aria-pressed={!listMode} onClick={() => list(false)}>
                <Grid2x2 size={15} />
              </button>
              <button aria-label="列表" title="列表" aria-pressed={listMode} onClick={() => list(true)}>
                <List size={15} />
              </button>
              <Search size={15} />
              <input
                type="search"
                autoFocus
                aria-label="搜索数据库类型"
                placeholder="搜索数据库类型"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="db-picker-body">
              <nav className="db-picker-categories" aria-label="数据库分类">
                {["全部", ...Object.keys(databaseCategories)].map((category) => (
                  <button
                    type="button"
                    key={category}
                    aria-pressed={databaseCategory === category}
                    onClick={() => {
                      setSearch("");
                      setDatabaseCategory(category);
                    }}
                  >
                    {category}
                  </button>
                ))}
              </nav>
              <section className="db-picker-content">
                <div className="db-picker-grid" data-list={listMode}>
                  {(search.trim() || databaseCategory === "全部"
                    ? Object.values(databaseCategories).flat()
                    : databaseCategories[databaseCategory]
                  )
                    .filter((engine) => engine.toLowerCase().includes(search.trim().toLowerCase()))
                    .map((engine) => {
                      const port = ports[engine];

                      return (
                        <button
                          type="button"
                          className="db-engine-card"
                          title={port ? "默认端口 " + port : "本地文件"}
                          key={engine}
                          onClick={() => {
                            setPicker(false);
                            setEditing({
                              ...initial,
                              engine,
                              port,
                              database:
                                driver(engine) === "PostgreSQL"
                                  ? "postgres"
                                  : driver(engine) === "Redis"
                                    ? "0"
                                    : "",
                            });
                          }}
                        >
                          <DbIcon engine={engine} size={listMode ? 22 : 34} />
                          <strong>{engine}</strong>
                        </button>
                      );
                    })}
                  {!(
                    search.trim() || databaseCategory === "全部"
                      ? Object.values(databaseCategories).flat()
                      : databaseCategories[databaseCategory]
                  ).some((engine) => engine.toLowerCase().includes(search.trim().toLowerCase())) && (
                    <p className="db-picker-empty">没有匹配的数据库类型</p>
                  )}
                </div>
              </section>
            </div>
          </div>
        </Modal>
      )}
      <div className="db-panel">
        {tabs.length > 0 && (
          <nav className="db-workspace-tabs">
            <div>
              {tabs.map((t, tabIdx) => (
                <div
                  key={t.id}
                  className="db-tab"
                  data-active={active === t.id}
                  data-tag={t.p.colorTag || undefined}
                  onContextMenu={(e) =>
                    context(e, [
                      { label: "关闭当前", action: () => guard([t], () => closeTabs([t])) },
                      {
                        label: "关闭其他",
                        action: () => {
                          const others = tabs.filter((x) => x.id !== t.id);
                          guard(others, () => closeTabs(others));
                        },
                      },
                      {
                        label: "关闭右侧",
                        action: () => {
                          const right = tabs.slice(tabIdx + 1);
                          guard(right, () => closeTabs(right));
                        },
                      },
                    ])
                  }
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      guard([t], () => closeTabs([t]));
                    }
                  }}
                >
                  <button
                    aria-current={active === t.id ? "page" : undefined}
                    onClick={() => focus(t.id)}
                    title={targetLabel(t.p) + (t.name ? " / " + t.name : "")}
                  >
                    <DbIcon engine={t.p.engine} size={14} />
                    <span>
                      {t.kind === "design" ? "设计 · " : ""}
                      {driver(t.p.engine) === "Redis" && t.kind === "table"
                        ? (t.name.split(":").pop() || t.name) + " · db" + (t.p.database || "0")
                        : `${t.name} · ${[t.p.database || caption(t.p), t.p.schema].filter(Boolean).join(".")}`}
                    </span>
                  </button>
                  <IconButton label={"关闭 " + t.name} onClick={() => guard([t], () => closeTabs([t]))}>
                    <X size={13} />
                  </IconButton>
                </div>
              ))}
            </div>
            {activeTab && !previewOnly(activeTab.p.engine) && (
              <IconButton label="新建查询" onClick={() => open(activeTab.p)}>
                <Plus size={15} />
              </IconButton>
            )}
          </nav>
        )}
        {tabs.map((t) => (
          <div key={t.id} className="db-sheet" hidden={t.id !== active}>
            <DbDocument
              tab={t}
              targets={targets}
              tables={nodes[scope(t.p)]?.catalog.objects.map((o) => o.name)}
              open={open}
              dirty={(changed) => {
                if (changed) dirty.current.add(t.id);
                else dirty.current.delete(t.id);
              }}
              refresh={() => fetchCatalog(t.p)}
              retarget={(p) => setTabs((old) => old.map((v) => (v.id === t.id ? { ...v, p } : v)))}
              onQuerySaved={(saved) =>
                setTabs((old) =>
                  old.map((v) => (v.id === t.id ? { ...v, name: saved.name, queryId: saved.id } : v)),
                )
              }
            />
          </div>
        ))}
        {renamingQuery && (
          <Modal title="重命名查询" dismiss={() => setRenamingQuery(undefined)}>
            <form
              className="dialog-content"
              onSubmit={(e) => {
                e.preventDefault();
                const updated = renameSavedQuery(
                  renamingQuery.scopeKey,
                  renamingQuery.item.id,
                  renamingQuery.draft,
                );
                if (updated) {
                  setTabs((old) =>
                    old.map((t) => (t.queryId === updated.id ? { ...t, name: updated.name } : t)),
                  );
                }
                setRenamingQuery(undefined);
              }}
            >
              <label className="field">
                <span>查询名称</span>
                <input
                  autoFocus
                  maxLength={80}
                  aria-label="查询名称"
                  value={renamingQuery.draft}
                  onChange={(e) =>
                    setRenamingQuery((old) => (old ? { ...old, draft: e.target.value } : old))
                  }
                />
              </label>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setRenamingQuery(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  确定
                </button>
              </footer>
            </form>
          </Modal>
        )}
        <Suspense>
          {toolModal?.kind === "createTable" && (
            <CreateTableModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async (tableName) => {
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", tableName);
              }}
            />
          )}
          {toolModal?.kind === "runSqlFile" && (
            <RunSqlFileModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "importData" && (
            <ImportDataModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "findInDb" && (
            <FindInDbModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
              openTable={(tbl, sql) => open(toolModal.p, "query", "查找 · " + tbl, sql)}
            />
          )}
          {toolModal?.kind === "processlist" && (
            <ProcesslistModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "schemaDiff" && (
            <SchemaDiffModal
              source={toolModal.p}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              openSql={(dst, sql) => open(dst, "query", "结构同步 SQL", sql)}
            />
          )}
          {toolModal?.kind === "objectInfo" && (
            <ObjectInfoModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "copyTable" && (
            <CopyTableModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async (newTable) => {
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", newTable);
              }}
            />
          )}
          {toolModal?.kind === "dataTransfer" && (
            <DataTransferModal
              source={toolModal.p}
              table={toolModal.table}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              done={async (dst) => {
                await fetchCatalog(dst);
              }}
            />
          )}
          {toolModal?.kind === "createDatabase" && (
            <CreateDatabaseModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async () => {
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "dataDictionary" && (
            <DataDictionaryModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "tableSpace" && (
            <TableSpaceModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "erDiagram" && (
            <ErDiagramModal
              p={toolModal.p}
              tables={toolModal.tables}
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "dataDiff" && (
            <DataDiffModal
              source={toolModal.p}
              table={toolModal.table}
              targets={targets.filter((t) => !previewOnly(t.engine) && (t.database || t.schema || t.engine === "SQLite"))}
              dismiss={() => setToolModal(undefined)}
              openSql={(dst, sql) => open(dst, "query", "数据同步 SQL", sql)}
            />
          )}
          {toolModal?.kind === "redisNewKey" && (
            <RedisNewKeyModal
              p={toolModal.p}
              dismiss={() => setToolModal(undefined)}
              created={async (keyName) => {
                await fetchCatalog(toolModal.p);
                open(toolModal.p, "table", keyName);
              }}
            />
          )}
          {toolModal?.kind === "redisInfo" && (
            <RedisInfoModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "redisBigKeys" && (
            <RedisBigKeysModal
              p={toolModal.p}
              keys={toolModal.keys}
              dismiss={() => setToolModal(undefined)}
              openKey={(k) => open(toolModal.p, "table", k)}
            />
          )}
          {toolModal?.kind === "mockData" && (
            <MockDataModal
              p={toolModal.p}
              table={toolModal.table}
              dismiss={() => setToolModal(undefined)}
              done={async () => {
                await fetchCatalog(toolModal.p);
              }}
            />
          )}
          {toolModal?.kind === "userGrants" && (
            <UserGrantsModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "redisPubSub" && (
            <RedisPubSubModal p={toolModal.p} dismiss={() => setToolModal(undefined)} />
          )}
          {toolModal?.kind === "backupPresets" && (
            <BackupPresetsModal
              p={toolModal.p}
              runDump={(target, withData) =>
                void task(async () => {
                  try {
                    await dump(target, withData, report);
                  } finally {
                    report("");
                  }
                })
              }
              dismiss={() => setToolModal(undefined)}
            />
          )}
          {toolModal?.kind === "shortcuts" && (
            <ShortcutsModal dismiss={() => setToolModal(undefined)} />
          )}
        </Suspense>
        {toolModal?.kind === "redisScan" && (
          <Modal title="按通配符 SCAN 扫描 Redis 键" dismiss={() => setToolModal(undefined)}>
            <form
              className="dialog-content"
              onSubmit={(e) => {
                e.preventDefault();
                const pat = toolModal.pattern.trim() || "*";
                const target = toolModal.p;
                setToolModal(undefined);
                void task(async () => {
                  const { wire } = await import("./dbClient");
                  const res = await request<{ rows: (string | null)[][] }>("database_document", {
                    profile: wire(target),
                    object: "",
                    action: "match",
                    value: pat,
                  });
                  const keys = res.rows.map((r) => r[0]).filter((k): k is string => Boolean(k));
                  setNodes((old) => {
                    const existing = old[scope(target)];
                    if (!existing) return old;
                    return {
                      ...old,
                      [scope(target)]: {
                        ...existing,
                        catalog: {
                          ...existing.catalog,
                          objects: keys.map((name) => ({ name, kind: "table" })),
                        },
                      },
                    };
                  });
                });
              }}
            >
              <label className="field">
                <span>匹配模式 (MATCH)</span>
                <input
                  autoFocus
                  value={toolModal.pattern}
                  onChange={(e) =>
                    setToolModal((o) => (o && o.kind === "redisScan" ? { ...o, pattern: e.target.value } : o))
                  }
                  placeholder="例如：spider-swarm:* 或 *session*"
                />
              </label>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setToolModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  扫描
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {quickJumpOpen && (() => {
          const q = quickJumpQuery.trim().toLowerCase();
          const allItems: { key: string; label: string; sub: string; run: () => void }[] = [];
          for (const node of Object.values(nodes)) {
            for (const o of node.catalog.objects) {
              if (!q || o.name.toLowerCase().includes(q)) {
                allItems.push({
                  key: scope(node.p) + ":" + o.kind + ":" + o.name,
                  label: o.name,
                  sub: [caption(node.p), node.p.database, node.p.schema].filter(Boolean).join(" / "),
                  run: () => open(node.p, o.kind === "view" ? "view" : "table", o.name),
                });
              }
            }
            if (!previewOnly(node.p.engine)) {
              for (const sq of listSavedQueries(scope(node.p))) {
                if (!q || sq.name.toLowerCase().includes(q)) {
                  allItems.push({
                    key: "q:" + sq.id,
                    label: "查询 · " + sq.name,
                    sub: [caption(node.p), node.p.database].filter(Boolean).join(" / "),
                    run: () => open(node.p, "query", sq.name, sq.sql, sq.id),
                  });
                }
              }
            }
          }
          const visible = allItems.slice(0, 40);
          return (
            <Modal title="快速跳转到对象 (Ctrl+P)" dismiss={() => setQuickJumpOpen(false)}>
              <div className="dialog-content">
                <input
                  autoFocus
                  type="search"
                  className="db-history-search"
                  placeholder="输入表名、视图名、Redis Key 或已保存查询名…"
                  value={quickJumpQuery}
                  onChange={(e) => {
                    setQuickJumpQuery(e.target.value);
                    setQuickJumpIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && visible.length) {
                      e.preventDefault();
                      setQuickJumpIdx((i) => (i + 1) % visible.length);
                    } else if (e.key === "ArrowUp" && visible.length) {
                      e.preventDefault();
                      setQuickJumpIdx((i) => (i - 1 + visible.length) % visible.length);
                    } else if (e.key === "Enter" && visible[quickJumpIdx]) {
                      e.preventDefault();
                      visible[quickJumpIdx].run();
                      setQuickJumpOpen(false);
                    }
                  }}
                />
                <div className="db-find-db-results">
                  {visible.map((item, idx) => (
                    <div
                      key={item.key}
                      className="db-saved-row"
                      data-selected={idx === quickJumpIdx || undefined}
                    >
                      <button
                        className="db-saved-item"
                        onClick={() => {
                          item.run();
                          setQuickJumpOpen(false);
                        }}
                      >
                        <strong>{item.label}</strong>
                        <code>{item.sub}</code>
                      </button>
                    </div>
                  ))}
                  {!visible.length && <p className="muted">没有匹配的已加载对象</p>}
                </div>
              </div>
            </Modal>
          );
        })()}
        {toolModal?.kind === "renameTable" && (
          <Modal title={`重命名表 · ${toolModal.table}`} dismiss={() => setToolModal(undefined)}>
            <form
              className="dialog-content"
              onSubmit={(e) => {
                e.preventDefault();
                const nextName = toolModal.draft.trim();
                if (!nextName || nextName === toolModal.table) return setToolModal(undefined);
                const { p: target, table: oldName } = toolModal;
                setToolModal(undefined);
                void task(async () => {
                  const sql = `ALTER TABLE ${ident(target, oldName)} RENAME TO ${ident(target, nextName)}`;
                  await query(target, sql, 0, 1, true);
                  await fetchCatalog(target);
                });
              }}
            >
              <label className="field">
                <span>新表名</span>
                <input
                  autoFocus
                  value={toolModal.draft}
                  onChange={(e) =>
                    setToolModal((old) =>
                      old && old.kind === "renameTable" ? { ...old, draft: e.target.value } : old,
                    )
                  }
                />
              </label>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setToolModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  重命名
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {redisTtlModal && (
          <Modal
            title={`批量设置 TTL · ${redisTtlModal.prefix}:*`}
            dismiss={() => setRedisTtlModal(undefined)}
          >
            <form
              className="db-alter-dialog"
              onSubmit={(e) => {
                e.preventDefault();
                const rawTtl = redisTtlModal.ttl.trim();
                const ttlVal = Number(rawTtl);
                if (!rawTtl || !Number.isInteger(ttlVal) || ttlVal < -1 || ttlVal === 0) {
                  setRedisTtlModal((old) =>
                    old ? { ...old, err: "TTL 必须是正整数，或 -1（永不过期 PERSIST）" } : old,
                  );
                  return;
                }
                const { p: target, keys } = redisTtlModal;
                setRedisTtlModal(undefined);
                void task(async () => {
                  const { wire } = await import("./dbClient");
                  for (const k of keys) {
                    const q =
                      '"' +
                      k.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\r", "\\r").replaceAll("\n", "\\n") +
                      '"';
                    const cmd = ttlVal === -1 ? `PERSIST ${q}` : `EXPIRE ${q} ${ttlVal}`;
                    await request("database_document", {
                      profile: wire(target),
                      object: k,
                      action: "command",
                      value: cmd,
                    });
                  }
                });
              }}
            >
              <div className="dialog-content">
                <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                  将对前缀 <code>{redisTtlModal.prefix}:*</code> 下的 <strong>{redisTtlModal.keys.length}</strong> 个键批量设置过期时间（秒），输入 <code>-1</code> 表示移除过期时间（PERSIST）。
                </p>
                <label className="db-alter-field">
                  <span>TTL（秒）</span>
                  <input
                    autoFocus
                    required
                    value={redisTtlModal.ttl}
                    onChange={(e) =>
                      setRedisTtlModal((old) => (old ? { ...old, ttl: e.target.value, err: undefined } : old))
                    }
                    placeholder="例如 3600 或 -1"
                  />
                </label>
                {redisTtlModal.err && <div className="warning-box">{redisTtlModal.err}</div>}
              </div>
              <footer className="dialog-actions">
                <button type="button" className="pill" onClick={() => setRedisTtlModal(undefined)}>
                  取消
                </button>
                <button type="submit" className="pill primary">
                  应用到 {redisTtlModal.keys.length} 个键
                </button>
              </footer>
            </form>
          </Modal>
        )}
        {!tabs.length && (
          <div className="db-idle">
            <Database size={24} />
            <p>{pending.size ? "正在连接…" : targets.length ? "数据库" : "未连接"}</p>
            <button className="pill" onClick={openPicker}>
              <Plus size={15} />
              新建连接
            </button>
            {targets.length > 0 &&
              savedSessionTabs.some((s) => targets.some((t) => t.id === s.profileId)) && (
                <button className="pill primary" onClick={restoreSessionTabs}>
                  恢复上次标签页 (
                  {savedSessionTabs.filter((s) => targets.some((t) => t.id === s.profileId)).length})
                </button>
              )}
          </div>
        )}
      </div>
    </section>
  );
}
