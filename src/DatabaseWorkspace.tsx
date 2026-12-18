import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Trash2,
  ChevronRight,
  Columns3,
  Database,
  Eye,
  Plus,
  Search,
  Table2,
  X,
  Server,
  Braces,
  FileCode2,
  Boxes,
  HardDrive,
  Globe2,
  Layers3,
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

import { ActionMenu, IconButton, Modal } from "./ui";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { query, discover, ident, scope, type Catalog, type Target } from "./dbClient";
import { DbDocument } from "./DbDocument";
import { cleanProfiles, savedKey, ports, driver, recoverProfiles, type SshSessionOption } from "./dbProfiles";
import { updateConfig } from "./settings";
import { dump } from "./dbDump";
import { targetLabel } from "./dbClient";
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
const engineFamily: Record<string, { family: string; tone: string; icon: typeof Database }> = {
  MySQL: { family: "关系型", tone: "mysql", icon: Database },
  PostgreSQL: { family: "关系型", tone: "postgres", icon: Braces },
  "SQL Server": { family: "关系型", tone: "sqlserver", icon: Server },
  Oracle: { family: "关系型", tone: "oracle", icon: Layers3 },
  MariaDB: { family: "关系型", tone: "maria", icon: Database },
  TiDB: { family: "分布式", tone: "tidb", icon: Boxes },
  "OceanBase (MySQL)": { family: "分布式", tone: "oceanbase", icon: Boxes },
  "Aurora MySQL": { family: "云数据库", tone: "aurora", icon: Globe2 },
  "Aurora PostgreSQL": { family: "云数据库", tone: "aurora", icon: Globe2 },
  CockroachDB: { family: "分布式", tone: "cockroach", icon: Globe2 },
  "YugabyteDB YSQL": { family: "分布式", tone: "yugabyte", icon: Globe2 },
  "PolarDB MySQL": { family: "云数据库", tone: "polardb", icon: Globe2 },
  SQLite: { family: "本地文件", tone: "sqlite", icon: FileCode2 },
  Redis: { family: "键值", tone: "redis", icon: HardDrive },
  Valkey: { family: "键值", tone: "valkey", icon: HardDrive },
  KeyDB: { family: "键值", tone: "keydb", icon: HardDrive },
  MongoDB: { family: "文档型", tone: "mongo", icon: Braces },
  ClickHouse: { family: "分析型", tone: "clickhouse", icon: Boxes },
  Elasticsearch: { family: "搜索", tone: "elastic", icon: Search },
  OpenSearch: { family: "搜索", tone: "opensearch", icon: Search },
};
function engineDetails(engine: string) {
  return engineFamily[engine] ?? { family: "数据库", tone: "default", icon: Database };
}
type Tab = {
  id: string;
  p: Target;
  kind: "query" | "table" | "view" | "design";
  name: string;
  seed?: string;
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
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const [databaseCategory, setDatabaseCategory] = useState("常用");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [progress, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<Menu>();
  const [confirm, setConfirm] = useState<{ message: string; run: () => void }>();
  const [nodes, setNodes] = useState<Record<string, { p: Target; catalog: Catalog }>>({});
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, focus] = useState("");
  const epochs = useRef(new Map<string, number>());
  const dirty = useRef(new Set<string>());
  const activeTab = tabs.find((t) => t.id === active);
  const targets = Object.values(nodes).map((n) => n.p);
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
    epochs.current.set(id, (epochs.current.get(id) ?? 0) + 1);
    closeTabs(tabs.filter((t) => t.p.id === id));
    setNodes((old) => Object.fromEntries(Object.entries(old).filter(([, n]) => n.p.id !== id)));
    void request("remote_disconnect", { id }).catch((e) => setError(String(e)));
  }
  function open(p: Target, kind: Tab["kind"] = "query", name = "查询", seed?: string) {
    const id = kind === "query" ? crypto.randomUUID() : JSON.stringify([scope(p), kind, name]);
    setTabs((old) => (old.some((t) => t.id === id) ? old : [...old, { id, p, kind, name, seed }]));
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
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function attach(p: Target) {
    if (driver(p.engine) === "PostgreSQL") {
      const names = await query(
        p,
        "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname,'CONNECT') ORDER BY datname",
        0,
        1000,
      );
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
    if(action==="quick"&&!p.rememberPassword&&p.engine!=="SQLite"){
       setEditing(cleanProfiles([p])[0]);
       return;
    }
    if (action === "quick" && p.rememberPassword && p.engine !== "SQLite") {
      const secret = await request<string | null>("read_db_credential", { profile: p.id, background: false });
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
        await attach(p);
      } catch (e) {
        setError(String(e));
        setEditing(cleanProfiles([p])[0]);
        throw e;
      }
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
  function profileMenu(p: Profile, online: boolean) {
    const remove = async () => {
      if (p.engine !== "SQLite") await request("forget_db_credential", { profile: p.id });
      disconnect(p.id);
      save(profiles.filter((v) => v.id !== p.id));
    };
    return [
      {
        label: online ? "断开连接" : "打开连接",
        action: () =>
          online
            ? guard(
                tabs.filter((t) => t.p.id === p.id),
                () => disconnect(p.id),
              )
            : void task(() => connect({ ...p, password: "" }, "quick")),
      },
      { label: "编辑连接", action: () => setEditing(p) },
      {
        label: "复制连接",
        icon: <Copy size={14} />,
        action: () =>
          save([
            { ...p, id: crypto.randomUUID(), rememberPassword: false, name: caption(p) + " 副本" },
            ...profiles,
          ]),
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
    if (!previewOnly(p.engine)) actions.unshift({ label: "新建查询", action: () => open(p) });
    return (
      <>
        {catalog.schemas?.map((schema) => {
          const target = { ...p, schema },
            loaded = nodes[scope(target)];
          return (
            <details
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
                      ? [{ label: "新建查询", action: () => open(db) }, ...dumpMenu(db)]
                      : []),
                  ])
                }
              >
                {name}
              </summary>
              {loaded && branch(db, loaded.catalog)}
            </details>
          );
        })}
        {["table", "view"].map((kind) => {
          const items = catalog.objects.filter((o) => o.kind === kind && match(o.name));
          if (!items.length) return null;
          return (
            <details key={kind} open>
              <summary onContextMenu={(e) => context(e, actions)}>
                {kind === "view"
                  ? "视图"
                  : driver(p.engine) === "Redis"
                    ? "键"
                    : p.engine === "MongoDB"
                      ? "集合"
                      : "表"}{" "}
                ({items.length})
              </summary>
              {items.map(({ name }) => {
                const show = () => open(p, kind === "view" ? "view" : "table", name);
                return (
                  <div
                    key={name}
                    data-active={activeTab && scope(activeTab.p) === scope(p) && activeTab.name === name}
                  >
                    <button
                      title={name}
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
                                  label: "清空表",
                                  action: () => open(p, "query", "清空表", "DELETE FROM " + ident(p, name)),
                                },
                                {
                                  label: "删除表",
                                  action: () => open(p, "query", "删除表", "DROP TABLE " + ident(p, name)),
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
        {driver(p.engine) === "Redis" && (
          <div>
            <button onClick={() => open(p, "view", "Redis 命令")}>
              <FileCode2 size={14} />
              Redis 命令
            </button>
          </div>
        )}
        {!catalog.databases && !previewOnly(p.engine) && (
          <div>
            <button onClick={() => open(p)}>
              <FileCode2 size={14} />
              新建查询
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <section className="db-workspace" aria-label="数据库工作区">
      {sidebar &&
        createPortal(
          <aside onContextMenu={(e) => context(e, [{ label: "新建连接", action: openPicker }])}>
            <header>
              <Database size={16} />
              <strong>数据库</strong>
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
            <div className="db-tree">
              {profiles.map((p) => {
                const node = nodes[scope({ ...p, database: "" })] ?? nodes[scope(p)];
                const items = profileMenu(p, !!node);
                if (node && p.engine === "SQLite") items.push(...dumpMenu(node.p));
                if (node && !previewOnly(p.engine))
                  items.unshift({ label: "新建查询", action: () => open(node.p) });
                return (
                  <details
                    key={p.id}
                    open={!!node}
                    onToggle={(e) => {
                      if (e.currentTarget.open && !node && !busy)
                        void task(() => connect({ ...p, password: "" }, "quick"));
                    }}
                  >
                    <summary onContextMenu={(e) => context(e, items)} title={caption(p)}>
                      <Database size={14} color={node ? "var(--good)" : "var(--muted)"} /> {caption(p)}
                    </summary>
                    {node && branch(node.p, node.catalog)}
                  </details>
                );
              })}
            </div>
          </aside>,
          sidebar,
        )}
      <ActionMenu
        label="对象操作"
        contextOnly
        context={menu}
        items={menu?.items ?? []}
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
          profile={editing}
          sessions={sessions}
          busy={busy}
          connect={async (p, a) => {
            setBusy(true);
            try {
              await connect(p, a);
            } finally {
              setBusy(false);
            }
          }}
          cancel={() => setEditing(undefined)}
        />
      )}
      {picker && (
        <Modal title="新建连接" size="medium" dismiss={() => setPicker(false)}>
          <div className="db-picker">
            <div className="db-picker-body">
              <nav className="db-picker-categories" aria-label="数据库分类">
                {Object.keys(databaseCategories).map((category) => (
                  <button
                    type="button"
                    key={category}
                    aria-pressed={databaseCategory === category}
                    onClick={() => setDatabaseCategory(category)}
                  >
                    {category}
                    <span>{databaseCategories[category].length}</span>
                  </button>
                ))}
              </nav>
              <section className="db-picker-content">
                <div className="db-picker-toolbar">
                  <Search size={15} />
                  <input
                    type="search"
                    autoFocus
                    placeholder="搜索类型"
                    aria-label="搜索数据库类型"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <span>
                    {
                      (search.trim()
                        ? Object.values(databaseCategories).flat()
                        : databaseCategories[databaseCategory]
                      ).filter((e) => e.toLowerCase().includes(search.trim().toLowerCase())).length
                    }{" "}
                    种
                  </span>
                </div>
                <div className="db-picker-grid">
                  {(search.trim()
                    ? Object.values(databaseCategories).flat()
                    : databaseCategories[databaseCategory]
                  )
                    .filter((engine) => engine.toLowerCase().includes(search.trim().toLowerCase()))
                    .map((engine) => {
                      const port = ports[engine];
                      const meta = engineDetails(engine);
                      const Icon = meta.icon;
                      return (
                        <button
                          type="button"
                          className="db-engine-card"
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
                          <span className={"db-engine-icon tone-" + meta.tone}>
                            <Icon size={18} />
                          </span>
                          <span className="db-engine-copy">
                            <strong>{engine}</strong>
                            <small>
                              {meta.family} · {port ? "默认端口 " + port : "本地文件"}
                            </small>
                          </span>
                          <ChevronRight size={15} />
                        </button>
                      );
                    })}
                  {!(
                    search.trim()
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
              {tabs.map((t) => (
                <div key={t.id} className="db-tab">
                  <button
                    className={active === t.id ? "active" : ""}
                    onClick={() => focus(t.id)}
                    title={targetLabel(t.p)}
                  >
                    {t.kind === "query" ? (
                      <FileCode2 size={14} />
                    ) : t.kind === "design" ? (
                      <Columns3 size={14} />
                    ) : (
                      <Table2 size={14} />
                    )}
                    {t.name} · {[t.p.database || caption(t.p), t.p.schema].filter(Boolean).join(".")}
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
              open={open}
              dirty={(changed) => {
                if (changed) dirty.current.add(t.id);
                else dirty.current.delete(t.id);
              }}
              refresh={() => fetchCatalog(t.p)}
              retarget={(p) => setTabs((old) => old.map((v) => (v.id === t.id ? { ...v, p } : v)))}
            />
          </div>
        ))}
        {!tabs.length && (
          <div className="db-idle">
            <Database size={24} />
            <p>{busy ? "正在连接…" : targets.length ? "数据库" : "未连接"}</p>
            <button className="pill" onClick={openPicker}>
              <Plus size={15} />
              新建连接
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
