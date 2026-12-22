export type DatabaseUrlFields = {
  engine: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  path: string;
  charset?: string;
  authSource?: string;
  disableTls?: boolean;
};

const DEFAULT_PORTS: Record<string, number> = {
  MySQL: 3306,
  MariaDB: 3306,
  TiDB: 4000,
  PostgreSQL: 5432,
  CockroachDB: 26257,
  Redis: 6379,
  MongoDB: 27017,
  "SQL Server": 1433,
  Oracle: 1521,
  ClickHouse: 8123,
  Elasticsearch: 9200,
  OpenSearch: 9200,
};

export function schemeToEngine(scheme: string): string | undefined {
  const base = scheme.toLowerCase().split("+")[0];
  if (base === "mysql") return "MySQL";
  if (base === "mariadb") return "MariaDB";
  if (base === "tidb") return "TiDB";
  if (base === "postgres" || base === "postgresql") return "PostgreSQL";
  if (base === "redis" || base === "rediss") return "Redis";
  if (base === "mongodb") return "MongoDB";
  if (base === "mssql" || base === "sqlserver") return "SQL Server";
  if (base === "oracle") return "Oracle";
  if (base === "clickhouse") return "ClickHouse";
  if (base === "elasticsearch") return "Elasticsearch";
  if (base === "opensearch") return "OpenSearch";
  if (base === "sqlite") return "SQLite";
  return undefined;
}

export function parseDatabaseUrl(
  rawInput: string,
  currentEngine: string,
  resolveDriver: (engine: string) => string = (e) => e,
): { values: Partial<DatabaseUrlFields>; detectedEngine?: string; warning?: string } {
  const raw = rawInput.trim();
  if (!raw) throw Error("请先粘贴数据库连接 URL");
  const match = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/);
  if (!match) throw Error("URL 格式无效，示例：mysql+aiomysql://user:pass@host:3306/db?charset=utf8mb4");
  const scheme = match[1].toLowerCase();
  const baseScheme = scheme.split("+")[0];
  const rest = match[2];
  const detectedEngine = schemeToEngine(scheme);

  if (baseScheme === "sqlite") {
    const filePath = decodeURIComponent(rest.replace(/^\/+/, "/").split("?")[0]);
    if (!filePath) throw Error("SQLite URL 中缺少文件路径");
    return { values: { path: filePath }, detectedEngine: "SQLite" };
  }

  let normalizedRest = rest;
  const authMatch = rest.match(/^(.*)@(\[[^\]]+\](?::\d+)?(?:[/?#].*)?|[^/?#@]+(?::\d+)?(?:[/?#].*)?)$/);
  if (authMatch) {
    const [, rawAuth, afterAt] = authMatch;
    const colonIdx = rawAuth.indexOf(":");
    const rawUser = colonIdx === -1 ? rawAuth : rawAuth.slice(0, colonIdx);
    const rawPass = colonIdx === -1 ? "" : rawAuth.slice(colonIdx + 1);
    const encodePart = (part: string) => {
      try {
        return encodeURIComponent(decodeURIComponent(part));
      } catch {
        return encodeURIComponent(part);
      }
    };
    normalizedRest =
      encodePart(rawUser) + (colonIdx === -1 ? "" : ":" + encodePart(rawPass)) + "@" + afterAt;
  }

  let parsed: URL;
  try {
    parsed = new URL("http://" + normalizedRest);
  } catch {
    throw Error("无法解析该连接 URL，请检查主机、端口或特殊字符是否已转义");
  }
  if (!parsed.hostname) throw Error("连接 URL 中缺少主机名");

  const values: Partial<DatabaseUrlFields> = {
    host: parsed.hostname.replace(/^\[|\]$/g, ""),
  };
  const portNum = parsed.port ? Number(parsed.port) : DEFAULT_PORTS[detectedEngine || currentEngine];
  if (portNum && Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535) {
    values.port = portNum;
  }
  if (parsed.username) {
    try {
      values.user = decodeURIComponent(parsed.username);
    } catch {
      values.user = parsed.username;
    }
  }
  if (parsed.password) {
    try {
      values.password = decodeURIComponent(parsed.password);
    } catch {
      values.password = parsed.password;
    }
  }
  const dbPath = parsed.pathname.replace(/^\/+/, "");
  if (dbPath) {
    try {
      values.database = decodeURIComponent(dbPath.split("/")[0]);
    } catch {
      values.database = dbPath.split("/")[0];
    }
  }

  const params = parsed.searchParams;
  const charset = params.get("charset");
  if (charset) values.charset = charset;
  const authSource = params.get("authSource") || params.get("authsource");
  if (authSource) values.authSource = authSource;

  const sslParam = (params.get("ssl") || params.get("tls") || "").toLowerCase();
  const sslMode = (params.get("sslmode") || params.get("ssl-mode") || "").toLowerCase();
  if (
    baseScheme === "rediss" ||
    scheme === "mongodb+srv" ||
    scheme.endsWith("+tls") ||
    scheme.endsWith("+ssl") ||
    sslParam === "true" ||
    sslParam === "1" ||
    ["require", "verify-ca", "verify-full"].includes(sslMode)
  ) {
    values.disableTls = false;
  } else if (sslParam === "false" || sslParam === "0" || sslMode === "disable") {
    values.disableTls = true;
  }

  let warning: string | undefined;
  const curFamily = resolveDriver(currentEngine);
  if (detectedEngine && resolveDriver(detectedEngine) !== curFamily) {
    warning = `已识别为 ${detectedEngine} 协议，当前选择的是 ${currentEngine}；已自动填充连接参数，请核对类型。`;
  }
  return { values, detectedEngine, warning };
}

export function buildDatabaseUrl(
  form: DatabaseUrlFields,
  includePassword: boolean,
  resolveDriver: (engine: string) => string = (e) => e,
): string {
  const eng = resolveDriver(form.engine);
  if (eng === "SQLite") return `sqlite:///${form.path.replace(/^\/+/, "")}`;
  const scheme =
    eng === "PostgreSQL"
      ? "postgresql"
      : eng === "Redis"
        ? form.disableTls
          ? "redis"
          : "rediss"
        : eng === "MongoDB"
          ? "mongodb"
          : eng === "SQL Server"
            ? "mssql"
            : eng.toLowerCase().replace(/\s+/g, "");
  const hasAuth = Boolean(form.user || form.password);
  const authUser = form.user ? encodeURIComponent(form.user) : "";
  const authPass = form.password
    ? ":" + (includePassword ? encodeURIComponent(form.password) : "***")
    : "";
  const auth = hasAuth ? `${authUser}${authPass}@` : "";
  const host = form.host.includes(":") && !form.host.startsWith("[") ? `[${form.host}]` : form.host;
  const db = form.database ? "/" + encodeURIComponent(form.database) : "";
  const qs = new URLSearchParams();
  if (form.charset && ["MySQL", "MariaDB", "TiDB"].includes(eng)) qs.set("charset", form.charset);
  if (form.authSource && eng === "MongoDB") qs.set("authSource", form.authSource);
  if (!form.disableTls && eng !== "Redis") qs.set("ssl", "true");
  const queryStr = qs.toString();
  return `${scheme}://${auth}${host}:${form.port}${db}${queryStr ? "?" + queryStr : ""}`;
}
