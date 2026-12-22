import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, Eye, EyeOff, FolderOpen, Link2, Plug } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { request, type Connection, type Host } from "./data";
import type { Preferences } from "./preferences";
import { attachJumpConnection } from "./sshJump";

import { advancedDefaults, driver, type SshSessionOption } from "./dbProfiles";
import { buildDatabaseUrl, parseDatabaseUrl } from "./dbUrl";
import { Modal, SelectField, IconButton } from "./ui";
export const initial = {
  ...advancedDefaults,
  id: "",
  authSource: "",
  engine: "MySQL",
  host: "localhost",
  port: 3306,
  database: "",
  user: "",
  name: "",
  path: "",
  disableTls: true,
  timeout: 20,
  sshHost: "",
  proxyHost: "",
  proxyPort: 8080,
  proxyUser: "",
  proxyPassword: "",
};
export type Profile = typeof initial & { colorTag?: string; group?: string };
export type Credentials = Profile & {
  password: string;
  sshConnection?: Connection;
  session?: string;
  rememberPassword?: boolean;
  clearStoredPassword?: boolean;
};
export const previewOnly = (engine: string) =>
  ["Redis", "MongoDB", "Oracle", "SQL Server", "ClickHouse", "Elasticsearch", "OpenSearch"].includes(
    driver(engine),
  );
export const caption = (p: Profile) =>
  p.name ||
  (p.engine === "SQLite"
    ? p.path.split(/[\\/]/).pop()!
    : p.database
      ? p.database + " @ " + p.host
      : p.host + ":" + p.port);
export type RemotePage = {
  columns: string[];
  rows: (string | null)[][];
  elapsedMs: number;
  hasMore: boolean;
  pageSize: number;
};
export const remote = (profile: Credentials, sql: string, offset = 0, mode: "query" | "catalog" = "query") =>
  request<RemotePage>("remote_read", {
    profile: { ...profile, engine: driver(profile.engine) },
    sql,
    offset,
    catalog: mode === "catalog",
  });

export function DatabaseConnect({
  profile,
  busy,
  connect,
  back,
  cancel,
  sessions,
  sshHosts = [],
  sshSettings,
}: {
  sessions: SshSessionOption[];
  sshHosts?: Host[];
  sshSettings?: Preferences["ssh"];
  profile: Profile;
  busy: boolean;
  connect: (p: Credentials, action: "test" | "save" | "saveOnly") => Promise<void>;
  back?: () => void;
  cancel?: () => void;
}) {
  const [form, setForm] = useState({ ...profile, password: "" });
  const [rememberPassword, setRememberPassword] = useState(profile.id ? profile.rememberPassword : true);
  const [visible, setVisible] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const passwordDirty = useRef(false);
  async function copyPassword() {
    if (!form.password) return;
    try {
      await writeText(form.password);
      setCopyStatus("密码已复制");
    } catch {
      setCopyStatus("复制失败，请检查剪贴板权限");
    }
  }
  useEffect(() => {
    if (!copyStatus) return;
    const timer = window.setTimeout(() => setCopyStatus(""), 2200);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);
  useEffect(() => {
    let mounted = true;
    if (!profile.id || !profile.rememberPassword || profile.engine === "SQLite") return;
    void request<string | null>("read_db_credential", { profile: profile.id, background: true })
      .then((secret) => {
        if (mounted && secret && !passwordDirty.current) setForm((value) => ({ ...value, password: secret }));
      })
      .catch((err) => {
        console.warn("read_db_credential failed:", err);
      });
    return () => {
      mounted = false;
    };
  }, [profile.id, profile.rememberPassword, profile.engine]);
  function hide() {
    setVisible(false);
  }
  useEffect(() => {
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [testing, setTesting] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");
  const local = form.engine === "SQLite";
  const engine = driver(form.engine);
  const requiredDb = ["Oracle", "PostgreSQL"].includes(engine);
  const [tab, setTab] = useState("连接");
  const tabs = ["连接", "网络与高级"];
  const tunnel = ["MySQL", "TiDB", "MariaDB", "PostgreSQL", "Redis", "SQL Server"].includes(engine);
  function applyParsedUrl() {
    try {
      const { values, warning } = parseDatabaseUrl(urlDraft, form.engine, driver);
      if ("password" in values) passwordDirty.current = true;
      setForm((current) => ({ ...current, ...values }));
      setFailed(false);
      setMessage(warning || "已从 URL 解析并填充连接参数");
      if (!warning) setUrlDraft("");
    } catch (e) {
      setFailed(true);
      setMessage(String(e));
    }
  }
  async function copyUrl(includePassword: boolean) {
    try {
      const built = buildDatabaseUrl(form, includePassword, driver);
      await writeText(built);
      setCopyStatus(includePassword ? "完整 URL（含密码）已复制" : "URL（已脱敏）已复制 · Shift+点击含密码");
    } catch {
      setCopyStatus("复制失败，请检查剪贴板权限");
    }
  }
  function change(values: Partial<Credentials>) {
    setCopyStatus("");
    setMessage("");
    if ("password" in values) passwordDirty.current = true;
    setForm((current) => ({ ...current, ...values }));
  }
  async function submit(mode: "test" | "connect" | "saveOnly") {
    const test = mode === "test";
    hide();
    setTesting(test);
    setMessage("");
    try {
      if (
        mode !== "saveOnly" &&
        !local &&
        (!form.host ||
          !form.port ||
          (!form.user && !["Redis", "MongoDB", "Elasticsearch", "OpenSearch", "ClickHouse"].includes(engine)))
      ) {
        setTab("连接");
        throw Error("请检查主机、端口和用户名");
      }
      if (mode !== "saveOnly" && requiredDb && !form.database.trim()) {
        setTab("连接");
        throw Error(engine === "Oracle" ? "请输入服务名" : "请填写初始数据库");
      }
      const session = form.sshHost ? sessions.find((s) => s.id === form.sshHost)?.session : undefined;
      const savedSshHost = form.sshHost && !session ? sshHosts.find((h) => h.id === form.sshHost) : undefined;
      const sshConnection = savedSshHost ? attachJumpConnection(savedSshHost, sshHosts, sshSettings) : undefined;
      if (mode !== "saveOnly" && form.sshHost && !session && !sshConnection) throw Error("请先选择有效的 SSH 资产");
      if (!form.disableTls && !!form.cert !== !!form.key) {
        setTab("网络与高级");
        throw Error("客户端证书和密钥需要一起设置");
      }
      if (
        !form.disableTls &&
        (form.sshHost || form.proxyHost) &&
        !["Elasticsearch", "ClickHouse", "OpenSearch"].includes(engine)
      )
        throw Error("当前转发无法校验目标主机证书，请更改转发或 SSL 配置");
      if (form.socket && (form.sshHost || form.proxyHost)) throw Error("本地套接字不能与转发同时使用");
      await connect(
        { ...form, session, sshConnection, rememberPassword, clearStoredPassword: passwordDirty.current && !form.password },
        mode === "saveOnly" ? "saveOnly" : test ? "test" : "save",
      );
      if (test) {
        setFailed(false);
        setMessage("连接成功");
      }
    } catch (e) {
      setFailed(true);
      setMessage(
        /server does not support TLS/i.test(String(e))
          ? "服务器不支持 TLS。请先确认网络可信，再取消勾选「使用 TLS」并重试。"
          : String(e),
      );
    }
  }
  async function browse() {
    try {
      const path = await request<string | null>("pick_local_path", {
        directory: false,
        initialDirectory: null,
        title: "选择 SQLite 文件",
      });
      if (path) change({ path });
    } catch (e) {
      setFailed(true);
      setMessage(String(e));
    }
  }
  const sql = !local && !previewOnly(form.engine);
  const mysql = sql && engine !== "PostgreSQL";
  const [newDb, setNewDb] = useState("");
  const [ssh, setSsh] = useState(!!form.sshHost);
  const [http, setHttp] = useState(!!form.proxyHost);
  function field(label: string, key: keyof Profile, type = "text", disabled = false) {
    return (
      <label>
        {label}
        <input
          type={type}
          disabled={disabled}
          autoComplete="off"
          value={String(form[key] || "")}
          onChange={(e) => change({ [key]: type === "number" ? Number(e.target.value) : e.target.value })}
        />
      </label>
    );
  }
  function file(label: string, key: "cert" | "ca" | "key") {
    return (
      <div className="db-file" key={key}>
        {field(label, key)}
        <IconButton
          label={"选择" + label}
          onClick={async () => {
            try {
              const path = await request<string | null>("pick_local_path", {
                directory: false,
                initialDirectory: null,
                title: "选择" + label,
              });
              if (path) change({ [key]: path });
            } catch (e) {
              setFailed(true);
              setMessage(String(e));
            }
          }}
        >
          <FolderOpen size={15} />
        </IconButton>
      </div>
    );
  }
  return (
    <Modal
      title={profile.engine + (profile.id ? " · 编辑连接" : " · 新建连接")}
      dismiss={() => {
        if (!busy || testing) cancel?.();
      }}
      movable
    >
      <form
        className="db-connect fixed-form"
        onSubmit={(e) => {
          e.preventDefault();
          if ((ssh && !form.sshHost) || (http && !form.proxyHost)) {
            setFailed(true);
            setTab("网络与高级");
            setMessage(ssh ? "请选择 SSH 资产" : "请填写代理地址");
            return;
          }
          if (
            !local &&
            (!form.host.trim() || !Number.isInteger(form.port) || form.port < 1 || form.port > 65535)
          ) {
            setTab("连接");
            setFailed(true);
            setMessage("主机或端口无效");
            return;
          }
          if (form.timeout < 1 || form.timeout > 120 || form.maxConnections < 1 || form.maxConnections > 10) {
            setTab("网络与高级");
            setFailed(true);
            setMessage("超时范围 1–120 秒，连接数范围 1–10");
            return;
          }
          void submit(form.autoConnect ? "connect" : "saveOnly");
        }}
      >
        {(!local || back) && (
          <nav className="db-tabs">
            {back && (
              <IconButton label="返回重选类型" disabled={busy} onClick={back}>
                <ArrowLeft size={16} />
              </IconButton>
            )}
            {!local &&
              tabs.map((t) => (
                <button
                  type="button"
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => {
                    hide();
                    setTab(t);
                  }}
                >
                  {t}
                </button>
              ))}
          </nav>
        )}
        <fieldset className="dialog-content form-grid" disabled={busy}>
          {tab === "连接" && (
            <>
              {!local && (
                <div className="db-url-bar">
                  <Link2 size={14} className="db-url-icon" />
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="从连接 URL 解析"
                    placeholder={
                      engine === "Redis"
                        ? "粘贴连接串，如 redis://:password@host:6379/0"
                        : engine === "MongoDB"
                          ? "粘贴连接串，如 mongodb://user:pass@host:27017/db?authSource=admin"
                          : engine === "PostgreSQL"
                            ? "粘贴连接串，如 postgresql+asyncpg://user:pass@host:5432/db"
                            : "粘贴连接串，如 mysql+aiomysql://user:pass@host:3306/db?charset=utf8mb4"
                    }
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyParsedUrl();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="pill"
                    disabled={!urlDraft.trim()}
                    onClick={applyParsedUrl}
                  >
                    解析填充
                  </button>
                </div>
              )}
              <label>
                连接名
                <input
                  data-modal-focus
                  value={form.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </label>
              <label>
                分组
                <input
                  value={form.group || ""}
                  placeholder="可选，如：生产环境 / 测试环境"
                  onChange={(e) => change({ group: e.target.value })}
                />
              </label>
              <label>
                环境颜色
                <div className="db-color-tags" role="radiogroup" aria-label="环境颜色">
                  {[
                    { value: "", label: "默认" },
                    { value: "prod", label: "生产" },
                    { value: "staging", label: "预发" },
                    { value: "test", label: "测试" },
                    { value: "dev", label: "开发" },
                  ].map((tag) => (
                    <button
                      key={tag.value || "none"}
                      type="button"
                      className={"db-color-chip" + ((form.colorTag || "") === tag.value ? " active" : "")}
                      data-tag={tag.value || "none"}
                      onClick={() => change({ colorTag: tag.value })}
                    >
                      <span className="db-color-dot" data-tag={tag.value || "none"} />
                      {tag.label}
                    </button>
                  ))}
                </div>
              </label>
              {local ? (
                <div className="db-file">
                  {field("数据库文件", "path")}
                  <IconButton label="浏览" onClick={browse}>
                    <FolderOpen size={15} />
                  </IconButton>
                </div>
              ) : (
                <>
                  {field("主机", "host")}
                  {field("端口", "port", "number")}
                  {field("用户名", "user")}
                  <div className="db-file">
                    <label>
                      密码
                      <input
                        type={visible ? "text" : "password"}
                        autoComplete="off"
                        spellCheck={false}
                        value={form.password}
                        onChange={(e) => change({ password: e.target.value })}
                      />
                    </label>
                    <IconButton
                      label={visible ? "隐藏密码" : "显示密码"}
                      onClick={() => setVisible(!visible)}
                    >
                      {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                    </IconButton>
                    <IconButton label="复制密码" disabled={!form.password} onClick={copyPassword}>
                      <Copy size={15} />
                    </IconButton>
                  </div>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={rememberPassword}
                      onChange={(e) => setRememberPassword(e.target.checked)}
                    />
                    保存密码
                  </label>
                </>
              )}
            </>
          )}
          {tab === "网络与高级" && (
            <>
              {field("请求超时（秒）", "timeout", "number")}
              {sql && field("最大连接数", "maxConnections", "number")}
              {mysql && (
                <label>
                  编码
                  <SelectField
                    label="编码"
                    value={form.charset}
                    options={["", "utf8mb4", "utf8", "latin1"].map((value) => ({
                      value,
                      label: value || "自动",
                    }))}
                    change={(charset) => change({ charset })}
                  />
                </label>
              )}
              {sql && field("本地套接字", "socket")}
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.autoConnect}
                  onChange={(e) => change({ autoConnect: e.target.checked })}
                />
                保存后自动连接
              </label>
            </>
          )}
          {tab === "连接" && !local && (requiredDb || engine === "Redis") && (
            <>
              {field(
                engine === "Oracle" ? "服务名" : engine === "Redis" ? "数据库编号" : "初始数据库",
                "database",
              )}
            </>
          )}
          {tab === "网络与高级" && !local && !["Elasticsearch", "OpenSearch"].includes(engine) && (
            <>
              {!requiredDb && engine !== "Redis" && field("初始数据库（可选）", "database")}
              {engine === "MongoDB" && field("认证数据库 (authSource)", "authSource")}
              {(mysql || engine === "MongoDB") && (
                <>
                  <div className="db-file">
                    <label>
                      自定义数据库
                      <input value={newDb} onChange={(e) => setNewDb(e.target.value)} />
                    </label>
                    <button
                      type="button"
                      className="pill"
                      disabled={!newDb.trim() || form.databases.includes(newDb.trim())}
                      onClick={() => {
                        change({ databases: [...form.databases, newDb.trim()] });
                        setNewDb("");
                      }}
                    >
                      添加
                    </button>
                  </div>
                  {form.databases.map((name: string) => (
                    <div key={name} className="db-file">
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={form.database === name}
                          onChange={(e) => change({ database: e.target.checked ? name : "" })}
                        />
                        {name} · 自动打开
                      </label>
                      <button
                        type="button"
                        className="pill"
                        onClick={() =>
                          change({
                            databases: form.databases.filter((v: string) => v !== name),
                            database: form.database === name ? "" : form.database,
                          })
                        }
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
          {tab === "网络与高级" && (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={!form.disableTls}
                  onChange={(e) => change({ disableTls: !e.target.checked })}
                />
                使用 SSL
              </label>
              {sql && !form.disableTls && (
                <fieldset>
                  <legend>证书验证</legend>
                  {file("客户端密钥", "key")}
                  {file("客户端证书", "cert")}
                  {file("CA 证书", "ca")}
                </fieldset>
              )}
            </>
          )}
          {tab === "网络与高级" && tunnel && (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={ssh}
                  onChange={(e) => {
                    setSsh(e.target.checked);
                    setHttp(false);
                    change({ sshHost: "", proxyHost: "" });
                  }}
                />
                使用 SSH 隧道
              </label>
              {ssh && (
                <label>
                  SSH 资产
                  <SelectField
                    disabled={!ssh}
                    label="SSH 资产"
                    value={form.sshHost}
                    change={(sshHost) => change({ sshHost })}
                    options={[
                      { value: "", label: "选择 SSH 资产（支持自动隧道与跳板链）" },
                      ...sessions.map((s) => ({ value: s.id, label: `已连接 · ${s.name}` })),
                      ...sshHosts
                        .filter((h) => !sessions.some((s) => s.id === h.id))
                        .map((h) => ({ value: h.id, label: `${h.name}（自动隧道）` })),
                    ]}
                    selectedLabel={
                      form.sshHost &&
                      !sessions.some((s) => s.id === form.sshHost) &&
                      !sshHosts.some((h) => h.id === form.sshHost)
                        ? "未找到该 SSH 资产"
                        : undefined
                    }
                  />
                </label>
              )}
            </>
          )}
          {tab === "网络与高级" &&
            (tunnel || ["Elasticsearch", "OpenSearch", "ClickHouse"].includes(engine)) && (
              <>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={http}
                    onChange={(e) => {
                      setHttp(e.target.checked);
                      setSsh(false);
                      change({ sshHost: "", proxyHost: "" });
                    }}
                  />
                  使用 HTTP 代理
                </label>
                {http && (
                  <fieldset>
                    {field("代理主机", "proxyHost")}
                    {field("端口", "proxyPort", "number")}
                    {field("用户名", "proxyUser")}
                    {field("密码（本次）", "proxyPassword", "password")}
                  </fieldset>
                )}
              </>
            )}
        </fieldset>
        {(message || copyStatus) && (
          <output
            className={failed && message ? "warning-box" : "connection-feedback"}
            role={failed && message ? "alert" : "status"}
          >
            {copyStatus || message}
          </output>
        )}
        <footer className="dialog-actions">
          <button type="button" className="pill" disabled={busy} onClick={() => void submit("test")}>
            <Plug size={14} />
            {testing && busy ? "测试中…" : "测试连接"}
          </button>
          {!local && (
            <button
              type="button"
              className="pill"
              disabled={busy || !form.host.trim()}
              title="点击复制脱敏 URL，Shift+点击复制含密码 URL"
              onClick={(e) => void copyUrl(e.shiftKey)}
            >
              <Copy size={13} />
              复制 URL
            </button>
          )}
          <button className="pill primary" disabled={busy}>
            确定
          </button>
          <button type="button" className="pill" disabled={busy && !testing} onClick={cancel}>
            取消
          </button>
        </footer>
      </form>
    </Modal>
  );
}
