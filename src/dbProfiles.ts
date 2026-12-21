export const savedKey = "kavro-db-profiles";
export const advancedDefaults = {
  rememberPassword: false,
  maxConnections: 3,
  charset: "",
  socket: "",
  ca: "",
  cert: "",
  key: "",
  databases: [] as string[],
  autoConnect: false,
};
export type SshSessionOption = { id: string; name: string; session: string };
const profileIdentity = (p: Record<string, unknown>) => {
  const seed = [p.engine, p.host, p.port, p.database, p.user, p.name, p.path]
    .map((v) => String(v ?? ""))
    .join("|");
  let hash = 2166136261;
  for (const char of seed) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return "db-" + (hash >>> 0).toString(36);
};
export function portableProfiles(value: unknown) {
  return cleanProfiles(value).map((p) => ({
    ...p,
    ca: "",
    cert: "",
    key: "",
    socket: "",
    rememberPassword: false,
    autoConnect: false,
  }));
}
export function restoreProfiles(value: unknown, previous: unknown) {
  const local = recoverProfiles(previous ?? []);
  return portableProfiles(value).map((p) => {
    const match = local.find(
      (q) =>
        q.id === p.id &&
        q.engine === p.engine &&
        q.host === p.host &&
        q.port === p.port &&
        q.user === p.user &&
        q.database === p.database &&
        q.authSource === p.authSource &&
        q.sshHost === p.sshHost &&
        q.proxyHost === p.proxyHost &&
        q.proxyUser === p.proxyUser &&
        q.proxyPort === p.proxyPort &&
        q.disableTls === p.disableTls,
    );
    if (!match) return p;
    const { ca, cert, key, socket, rememberPassword, autoConnect } = match;
    return { ...p, ca, cert, key, socket, rememberPassword, autoConnect };
  });
}
export function recoverProfiles(value: unknown) {
  let rejected = 0;
  const valid = (Array.isArray(value) ? value : [value]).flatMap((item) => {
    try {
      return cleanProfiles([item]);
    } catch {
      rejected++;
      return [];
    }
  });
  if (rejected) localStorage.setItem("kavro-local-invalid-db-count", String(rejected));
  return valid;
}
export const ports: Record<string, number> = {
  MySQL: 3306,
  TiDB: 4000,
  PostgreSQL: 5432,
  MariaDB: 3306,
  SQLite: 0,
  MongoDB: 27017,
  Redis: 6379,
  Oracle: 1521,
  "SQL Server": 1433,
  ClickHouse: 8123,
  Elasticsearch: 9200,
  OpenSearch: 9200,
  Valkey: 6379,
  KeyDB: 6379,
  "OceanBase (MySQL)": 2881,
  "Aurora MySQL": 3306,
  "Aurora PostgreSQL": 5432,
  "PolarDB MySQL": 3306,
  CockroachDB: 26257,
  "YugabyteDB YSQL": 5433,
};
export function driver(engine: string) {
  if (["OceanBase (MySQL)", "Aurora MySQL", "PolarDB MySQL"].includes(engine)) return "MySQL";
  if (["Aurora PostgreSQL", "CockroachDB", "YugabyteDB YSQL"].includes(engine)) return "PostgreSQL";
  if (["Valkey", "KeyDB"].includes(engine)) return "Redis";
  return engine;
}
export function cleanProfiles(value: unknown) {
  if (!Array.isArray(value)) throw Error("数据库连接格式错误");
  return value.map((p) => {
    if (!p || !Object.hasOwn(ports, p.engine) || !Number.isInteger(p.port) || p.port < 0 || p.port > 65535)
      throw Error("不支持的数据库连接");
    const text = (key: string) => (typeof p[key] === "string" ? p[key] : "");
    const host = text("host");
    if (/[\s/@?#]/.test(host)) throw Error("主机仅支持域名或 IP");
    return {
      id: text("id") || profileIdentity(p),
      engine: text("engine"),
      name: text("name"),
      host,
      port: Number(p.port),
      database: text("database"),
      authSource: text("authSource"),
      user: text("user"),
      path: p.engine === "SQLite" ? text("path") : "",
      disableTls: p.disableTls !== false,
      rememberPassword: p.rememberPassword === true,
      maxConnections: Number.isInteger(p.maxConnections) ? Math.min(10, Math.max(1, p.maxConnections)) : 3,
      charset: text("charset"),
      socket: text("socket"),
      ca: text("ca"),
      cert: text("cert"),
      key: text("key"),
      databases: Array.isArray(p.databases)
        ? p.databases.filter((v: unknown): v is string => typeof v === "string" && !!v)
        : ([] as string[]),
      autoConnect: p.autoConnect === true,
      timeout: Number.isInteger(p.timeout) ? p.timeout : 20,
      sshHost: text("sshHost"),
      proxyHost: /^[^\s/@?#]+$/.test(text("proxyHost")) ? text("proxyHost") : "",
      proxyPort: Number.isInteger(p.proxyPort) ? p.proxyPort : 8080,
      proxyUser: text("proxyUser"),
      proxyPassword: "",
      ...(text("colorTag") ? { colorTag: text("colorTag") } : {}),
      ...(text("group") ? { group: text("group") } : {}),
    };
  });
}
