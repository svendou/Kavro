import { useEffect, useState } from "react";
import { DbErrorBanner } from "./DbModalFeedback";
import { Plus, RefreshCw, Search } from "lucide-react";
import { Modal, SelectField } from "./ui";
import { query, type Target, wire } from "./dbClient";

export function RedisNewKeyModal({
  p,
  dismiss,
  created,
}: {
  p: Target;
  dismiss: () => void;
  created: (keyName: string) => Promise<void>;
}) {
  const [keyName, setKeyName] = useState("");
  const [keyType, setKeyType] = useState<"string" | "hash" | "list" | "set">("string");
  const [field, setField] = useState("");
  const [val, setVal] = useState("");
  const [ttl, setTtl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    const k = keyName.trim();
    if (!k) return setError("请输入 Key 名称");
    setBusy(true);
    setError("");
    const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    try {
      let cmd = "";
      if (keyType === "string") cmd = `SET ${q(k)} ${q(val)}`;
      else if (keyType === "hash") cmd = `HSET ${q(k)} ${q(field || "field1")} ${q(val)}`;
      else if (keyType === "list") cmd = `RPUSH ${q(k)} ${q(val)}`;
      else cmd = `SADD ${q(k)} ${q(val)}`;
      const { request } = await import("./data");
      await request("database_document", { profile: wire(p), object: k, action: "command", value: cmd });
      if (ttl.trim() && /^\d+$/.test(ttl.trim())) {
        await request("database_document", {
          profile: wire(p),
          object: k,
          action: "command",
          value: `EXPIRE ${q(k)} ${ttl.trim()}`,
        });
      }
      await created(k);
      dismiss();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="新增 Redis 键" dismiss={() => !busy && dismiss()}>
      <div className="dialog-content">
        <label className="field">
          <span>键名 (Key)</span>
          <input autoFocus value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="如：app:user:1001" />
        </label>
        <SelectField
          label="数据类型"
          value={keyType}
          change={(v) => setKeyType(v as "string" | "hash" | "list" | "set")}
          options={[
            { value: "string", label: "String" },
            { value: "hash", label: "Hash" },
            { value: "list", label: "List" },
            { value: "set", label: "Set" },
          ]}
        />
        {keyType === "hash" && (
          <label className="field">
            <span>初始 Field</span>
            <input value={field} onChange={(e) => setField(e.target.value)} placeholder="field1" />
          </label>
        )}
        <label className="field">
          <span>初始值 (Value)</span>
          <textarea rows={4} className="mono" value={val} onChange={(e) => setVal(e.target.value)} />
        </label>
        <label className="field">
          <span>TTL 过期时间（秒，留空为永不过期）</span>
          <input value={ttl} onChange={(e) => setTtl(e.target.value.replace(/\D/g, ""))} placeholder="可选" />
        </label>
        <DbErrorBanner message={error} />
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" disabled={busy} onClick={dismiss}>
          取消
        </button>
        <button type="button" className="pill primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "创建中…" : "创建"}
        </button>
      </footer>
    </Modal>
  );
}

export function RedisInfoModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [metrics, setMetrics] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  async function loadInfo() {
    setBusy(true);
    setError("");
    try {
      const { request } = await import("./data");
      const res = await request<{ rows: (string | null)[][] }>("database_document", {
        profile: wire(p),
        object: "",
        action: "command",
        value: "INFO",
      });
      const raw = res.rows.map((r) => r[0] ?? "").join("\n");
      const map: Record<string, string> = {};
      for (const line of raw.split(/\r?\n/)) {
        if (!line || line.startsWith("#")) continue;
        const idx = line.indexOf(":");
        if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      const hits = Number(map.keyspace_hits ?? 0);
      const misses = Number(map.keyspace_misses ?? 0);
      const ratio = hits + misses > 0 ? ((hits / (hits + misses)) * 100).toFixed(1) + "%" : "-";
      const items: [string, string][] = [
        ["Redis 版本", map.redis_version ?? "-"],
        ["运行模式", map.redis_mode ?? "-"],
        ["运行时长", map.uptime_in_days ? `${map.uptime_in_days} 天 (${map.uptime_in_seconds}s)` : "-"],
        ["当前连接数", map.connected_clients ?? "-"],
        ["已用内存", map.used_memory_human ?? "-"],
        ["峰值内存", map.used_memory_peak_human ?? "-"],
        ["缓存命中率", `${ratio} (hits=${hits}, misses=${misses})`],
        ["每秒命令数 (ops)", map.instantaneous_ops_per_sec ?? "-"],
      ];
      Object.entries(map)
        .filter(([k]) => /^db\d+$/.test(k))
        .forEach(([k, v]) => items.push([`Keyspace (${k})`, v]));
      setMetrics(items);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadInfo();
  }, [p.id, p.database]);

  return (
    <Modal title={`Redis 服务器信息 · ${p.name || p.host}`} dismiss={dismiss}>
      <div className="dialog-content">
        <div className="db-proc-bar">
          <span className="muted">实时运行指标 (INFO)</span>
          <button type="button" className="pill" disabled={busy} onClick={() => void loadInfo()}>
            <RefreshCw size={13} /> 刷新
          </button>
        </div>
        <DbErrorBanner message={error} />
        {busy ? (
          <p className="muted">正在读取 Redis INFO…</p>
        ) : (
          <dl className="db-info-grid">
            {metrics.map(([k, v]) => (
              <div key={k} className="db-info-row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill primary" onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function RedisBigKeysModal({
  p,
  keys,
  dismiss,
  openKey,
}: {
  p: Target;
  keys: string[];
  dismiss: () => void;
  openKey: (k: string) => void;
}) {
  const [rows, setRows] = useState<{ key: string; type: string; size: number }[]>([]);
  const [busy, setBusy] = useState(true);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let alive = true;
    async function scan() {
      setBusy(true);
      const { request } = await import("./data");
      const sampled = keys.slice(0, 80);
      const list: { key: string; type: string; size: number }[] = [];
      const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
      for (let i = 0; i < sampled.length; i++) {
        if (!alive) return;
        const k = sampled[i];
        setProgress(i + 1);
        try {
          const tRes = await request<{ rows: (string | null)[][] }>("database_document", {
            profile: wire(p),
            object: k,
            action: "command",
            value: `TYPE ${q(k)}`,
          });
          const t = (tRes.rows[0]?.[0] ?? "string").toLowerCase();
          const lenCmd =
            t === "hash"
              ? "HLEN"
              : t === "list"
                ? "LLEN"
                : t === "set"
                  ? "SCARD"
                  : t === "zset"
                    ? "ZCARD"
                    : "STRLEN";
          const sRes = await request<{ rows: (string | null)[][] }>("database_document", {
            profile: wire(p),
            object: k,
            action: "command",
            value: `${lenCmd} ${q(k)}`,
          });
          list.push({ key: k, type: t, size: Number(sRes.rows[0]?.[0] ?? 0) });
        } catch (err) {
          console.warn("扫描 Redis key 大小失败:", k, err);
        }
      }
      if (alive) {
        setRows(list.sort((a, b) => b.size - a.size).slice(0, 20));
        setBusy(false);
      }
    }
    void scan();
    return () => {
      alive = false;
    };
  }, [p.id, p.database, keys.join(",")]);

  const maxSize = Math.max(...rows.map((r) => r.size), 1);

  return (
    <Modal title={`Redis BigKeys Top 20 · db${p.database || "0"}`} dismiss={dismiss}>
      <div className="dialog-content db-proc-modal">
        {busy ? (
          <p className="muted">正在扫描大键：{progress} / {Math.min(80, keys.length)}…</p>
        ) : (
          <div className="db-design-grid-wrap">
            <table className="db-design-grid">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>类型</th>
                  <th>长度 / 字节</th>
                  <th>占比</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <button
                        type="button"
                        className="db-count-btn"
                        title={r.key}
                        onClick={() => {
                          openKey(r.key);
                          dismiss();
                        }}
                      >
                        {r.key.length > 42 ? r.key.slice(0, 42) + "…" : r.key}
                      </button>
                    </td>
                    <td>{r.type}</td>
                    <td>{r.size}</td>
                    <td style={{ minWidth: 100 }}>
                      <div className="db-space-bar">
                        <span style={{ width: `${Math.max(2, (r.size / maxSize) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill primary" onClick={dismiss}>
          关闭
        </button>
      </footer>
    </Modal>
  );
}

export function RedisPubSubModal({ p, dismiss }: { p: Target; dismiss: () => void }) {
  const [channel, setChannel] = useState("");
  const [message, setMessage] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function publish() {
    if (!channel.trim() || !message.trim()) return;
    setBusy(true);
    setError("");
    const q = (s: string) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    try {
      const { request } = await import("./data");
      const res = await request<{ rows: (string | null)[][] }>("database_document", {
        profile: wire(p),
        object: "",
        action: "command",
        value: `PUBLISH ${q(channel.trim())} ${q(message)}`,
      });
      const receivers = res.rows[0]?.[0] ?? "0";
      setLogs((old) => [`[${new Date().toLocaleTimeString()}] PUBLISH ${channel.trim()} -> ${receivers} 个订阅者收到`, ...old]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Redis Pub/Sub 调试 · ${p.name || p.host}`} dismiss={dismiss}>
      <div className="dialog-content">
        <label className="field">
          <span>频道名 (Channel)</span>
          <input autoFocus value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="例如：events:order" />
        </label>
        <label className="field">
          <span>发布消息内容 (Payload)</span>
          <textarea rows={4} className="mono" value={message} onChange={(e) => setMessage(e.target.value)} placeholder='{"event":"created"}' />
        </label>
        <DbErrorBanner message={error} />
        {logs.length > 0 && <pre className="command-output db-ddl-preview">{logs.join("\n")}</pre>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="pill" onClick={dismiss}>
          关闭
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={busy || !channel.trim() || !message.trim()}
          onClick={() => void publish()}
        >
          {busy ? "发送中…" : "发布消息 (PUBLISH)"}
        </button>
      </footer>
    </Modal>
  );
}
