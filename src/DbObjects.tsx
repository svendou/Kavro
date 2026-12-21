import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IconButton, Modal, SelectField } from "./ui";
import { request } from "./data";
import { wire, type Target, type Page } from "./dbClient";
import { driver } from "./dbProfiles";
import { decodeBase64Bytes, formatHexBytes, tryDecompressBytes } from "./dbExtraUtils";

function documentId(value: string, index: number) {
  try {
    return JSON.stringify(JSON.parse(value)?._id) ?? String(index + 1);
  } catch {
    return "无效文档 " + (index + 1);
  }
}

function toHexDump(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, 4096); i += 16) {
    const slice = bytes.slice(i, i + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47, " ")}  ${ascii}`);
  }
  if (bytes.length > 4096) lines.push(`... 共 ${bytes.length} 字节（仅预览前 4096 字节）`);
  return lines.join("\n");
}

function quoteRedisArg(s: string) {
  return '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\r", "\\r") + '"';
}

export function DbObjects({
  p,
  name,
  page,
  show,
  refresh,
  reloadKey,
  fail,
}: {
  p: Target;
  name: string;
  page?: Page;
  show: (r: Page) => void;
  refresh: () => Promise<unknown>;
  reloadKey?: () => void;
  fail: (msg: string) => void;
}) {
  const redis = driver(p.engine) === "Redis";
  const isRedisKey = redis && Boolean(name) && name !== "Redis 命令";
  const [value, edit] = useState(redis ? "" : "{}");
  const [action, setAction] = useState(redis ? "command" : "find");
  const [ttlDraft, setTtlDraft] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [decompressedCodec, setDecompressedCodec] = useState<"gzip" | "deflate" | null>(null);
  const [viewMode, setViewMode] = useState<"text" | "json" | "hex">("text");
  const [newEntryField, setNewEntryField] = useState("");
  const [newEntryVal, setNewEntryVal] = useState("");
  const [pending, confirm] = useState(false),
    [busy, wait] = useState(false);
  const [documents, saveDocuments] = useState<string[]>([]);

  const keyType = isRedisKey && page?.columns[0] === "类型" ? (page.rows[0]?.[0] ?? "string") : "";
  const keyVal = isRedisKey && page?.columns[0] === "类型" ? (page.rows[0]?.[1] ?? "") : "";
  const keyTtl = isRedisKey && page?.columns[0] === "类型" ? (page.rows[0]?.[2] ?? "-1") : "";
  const isBase64Binary = isRedisKey && keyVal.startsWith("base64:");
  const hasBinaryChars = isBase64Binary || (isRedisKey && /[\ufffd\x00-\x08\x0e-\x1f]/.test(keyVal));

  useEffect(() => {
    if (!isRedisKey) return;
    let alive = true;
    setTtlDraft(keyTtl);
    setDecompressedCodec(null);
    if (keyVal.startsWith("base64:")) {
      try {
        const bytes = decodeBase64Bytes(keyVal.slice(7));
        setRawBytes(bytes);
        setKeyDraft("");
        setViewMode("hex");
        void tryDecompressBytes(bytes).then((res) => {
          if (!alive || !res) return;
          setDecompressedCodec(res.codec);
          setKeyDraft(res.text);
          try {
            JSON.parse(res.text);
            setViewMode("json");
          } catch {
            setViewMode("text");
          }
        });
      } catch {
        setRawBytes(null);
        setKeyDraft(keyVal);
        setViewMode("hex");
      }
      return () => {
        alive = false;
      };
    }
    setRawBytes(null);
    setKeyDraft(keyVal);
    if (/[\ufffd\x00-\x08\x0e-\x1f]/.test(keyVal)) {
      setViewMode("hex");
    } else {
      try {
        JSON.parse(keyVal);
        setViewMode("json");
      } catch {
        setViewMode("text");
      }
    }
    return () => {
      alive = false;
    };
  }, [isRedisKey, name, keyVal, keyTtl]);

  const parsedCollection = useMemo(() => {
    if (!isRedisKey || !keyVal) return null;
    try {
      const parsed = JSON.parse(keyVal);
      if (keyType === "hash" && Array.isArray(parsed)) {
        return { kind: "hash" as const, pairs: parsed as [string, string][] };
      }
      if ((keyType === "list" || keyType === "set") && Array.isArray(parsed)) {
        return { kind: keyType as "list" | "set", items: parsed as string[] };
      }
      if (keyType === "zset" && Array.isArray(parsed)) {
        const pairs: [string, string][] = [];
        for (let i = 0; i < parsed.length; i += 2) {
          pairs.push([String(parsed[i] ?? ""), String(parsed[i + 1] ?? "0")]);
        }
        return { kind: "zset" as const, pairs };
      }
    } catch {}
    return null;
  }, [isRedisKey, keyType, keyVal]);

  async function runDirect(act: string, val: string, reloadAfter = false) {
    wait(true);
    confirm(false);
    fail("");
    try {
      const result = await request<Page>("database_document", {
        profile: wire(p),
        object: name,
        action: act,
        value: val,
      });
      if (!isRedisKey || act === "match") show(result);
      if (act === "command") {
        await refresh();
        if (reloadAfter) reloadKey?.();
      }
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }

  // Dedicated Redis Key Workbench (fixes garbled 1-row table & cluttered toolbar)
  if (isRedisKey) {
    const formattedJson = (() => {
      if (viewMode !== "json") return keyDraft;
      try {
        return JSON.stringify(JSON.parse(keyDraft), null, 2);
      } catch {
        return keyDraft;
      }
    })();

    return (
      <div className="db-redis-workbench">
        <div className="db-redis-header">
          <span className="db-redis-type-badge" data-type={keyType}>
            {(keyType || "string").toUpperCase()}
          </span>
          <code className="db-redis-key-name" title={name}>
            {name}
          </code>
          <IconButton label="复制键名" onClick={() => void writeText(name).catch((e) => fail(String(e)))}>
            <Copy size={13} />
          </IconButton>
          <div className="db-redis-ttl">
            <span>TTL</span>
            <input
              aria-label="TTL 秒数"
              value={ttlDraft}
              onChange={(e) => setTtlDraft(e.target.value.replace(/[^\d-]/g, ""))}
              placeholder="-1"
            />
            <button
              type="button"
              className="pill"
              disabled={busy || !ttlDraft}
              onClick={() =>
                void runDirect(
                  "command",
                  ttlDraft === "-1" ? `PERSIST ${quoteRedisArg(name)}` : `EXPIRE ${quoteRedisArg(name)} ${ttlDraft}`,
                  true,
                )
              }
            >
              更新 TTL
            </button>
          </div>
          <IconButton label="刷新键值" disabled={busy} onClick={() => reloadKey?.()}>
            <RefreshCw size={14} />
          </IconButton>
          <IconButton
            label="删除此键"
            disabled={busy}
            onClick={() => void runDirect("command", `DEL ${quoteRedisArg(name)}`, false)}
          >
            <Trash2 size={14} />
          </IconButton>
        </div>

        {parsedCollection?.kind === "hash" ? (
          <div className="db-redis-collection">
            <div className="db-redis-add-row">
              <input
                placeholder="Field"
                value={newEntryField}
                onChange={(e) => setNewEntryField(e.target.value)}
              />
              <input
                placeholder="Value"
                value={newEntryVal}
                onChange={(e) => setNewEntryVal(e.target.value)}
              />
              <button
                type="button"
                className="pill primary"
                disabled={busy || !newEntryField.trim()}
                onClick={async () => {
                  await runDirect(
                    "command",
                    `HSET ${quoteRedisArg(name)} ${quoteRedisArg(newEntryField)} ${quoteRedisArg(newEntryVal)}`,
                    true,
                  );
                  setNewEntryField("");
                  setNewEntryVal("");
                }}
              >
                <Plus size={13} /> 添加字段
              </button>
            </div>
            <div className="db-design-grid-wrap db-designer-table-wrap">
              <table className="db-design-grid">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Field</th>
                    <th>Value</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedCollection.pairs.map(([f, v], idx) => (
                    <tr key={f + idx}>
                      <td>{idx + 1}</td>
                      <td><code>{f}</code></td>
                      <td title={v}>{v}</td>
                      <td>
                        <IconButton
                          label="删除字段"
                          disabled={busy}
                          onClick={() =>
                            void runDirect("command", `HDEL ${quoteRedisArg(name)} ${quoteRedisArg(f)}`, true)
                          }
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : parsedCollection?.kind === "zset" ? (
          <div className="db-redis-collection">
            <div className="db-redis-add-row">
              <input
                placeholder="Score (数字)"
                value={newEntryField}
                onChange={(e) => setNewEntryField(e.target.value)}
              />
              <input
                placeholder="Member"
                value={newEntryVal}
                onChange={(e) => setNewEntryVal(e.target.value)}
              />
              <button
                type="button"
                className="pill primary"
                disabled={busy || !newEntryField.trim() || !newEntryVal.trim()}
                onClick={async () => {
                  await runDirect(
                    "command",
                    `ZADD ${quoteRedisArg(name)} ${newEntryField.trim()} ${quoteRedisArg(newEntryVal)}`,
                    true,
                  );
                  setNewEntryField("");
                  setNewEntryVal("");
                }}
              >
                <Plus size={13} /> 添加成员
              </button>
            </div>
            <div className="db-design-grid-wrap db-designer-table-wrap">
              <table className="db-design-grid">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Member</th>
                    <th>Score</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedCollection.pairs.map(([m, s], idx) => (
                    <tr key={m + idx}>
                      <td>{idx + 1}</td>
                      <td title={m}>{m}</td>
                      <td><code>{s}</code></td>
                      <td>
                        <IconButton
                          label="移除成员"
                          disabled={busy}
                          onClick={() =>
                            void runDirect("command", `ZREM ${quoteRedisArg(name)} ${quoteRedisArg(m)}`, true)
                          }
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : parsedCollection && (parsedCollection.kind === "list" || parsedCollection.kind === "set") ? (
          <div className="db-redis-collection">
            <div className="db-redis-add-row">
              <input
                placeholder="新增元素值"
                value={newEntryVal}
                onChange={(e) => setNewEntryVal(e.target.value)}
              />
              <button
                type="button"
                className="pill primary"
                disabled={busy || !newEntryVal.trim()}
                onClick={async () => {
                  const cmd = parsedCollection.kind === "list" ? "RPUSH" : "SADD";
                  await runDirect("command", `${cmd} ${quoteRedisArg(name)} ${quoteRedisArg(newEntryVal)}`, true);
                  setNewEntryVal("");
                }}
              >
                <Plus size={13} /> 添加元素
              </button>
            </div>
            <div className="db-design-grid-wrap db-designer-table-wrap">
              <table className="db-design-grid">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Value</th>
                    {parsedCollection.kind === "set" && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {parsedCollection.items.map((item, idx) => (
                    <tr key={idx}>
                      <td>{idx}</td>
                      <td title={item}>{item}</td>
                      {parsedCollection.kind === "set" && (
                        <td>
                          <IconButton
                            label="移除元素"
                            disabled={busy}
                            onClick={() =>
                              void runDirect("command", `SREM ${quoteRedisArg(name)} ${quoteRedisArg(item)}`, true)
                            }
                          >
                            <Trash2 size={13} />
                          </IconButton>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="db-redis-string-pane">
            <div className="db-redis-viewbar">
              <div className="db-proc-tabs">
                {(
                  [
                    ["text", "文本"],
                    ["json", "JSON"],
                    ["hex", "Hex (十六进制)"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    className={"pill" + (viewMode === m ? " primary" : "")}
                    onClick={() => setViewMode(m)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="muted">
                {rawBytes
                  ? `原始 ${rawBytes.length} 字节` + (decompressedCodec ? ` · 解压后 ${keyDraft.length} 字符` : "")
                  : `${keyDraft.length} 字符 · ${new TextEncoder().encode(keyDraft).length} 字节`}
              </span>
              <div className="db-redis-save-actions">
                <button
                  type="button"
                  className="pill"
                  onClick={() =>
                    void writeText(
                      viewMode === "hex"
                        ? rawBytes
                          ? formatHexBytes(rawBytes)
                          : toHexDump(keyDraft)
                        : viewMode === "json"
                          ? formattedJson
                          : keyDraft,
                    ).catch(() => {})
                  }
                >
                  <Copy size={13} /> 复制
                </button>
                {!hasBinaryChars && viewMode !== "hex" && (
                  <button
                    type="button"
                    className="pill primary"
                    disabled={busy || keyDraft === keyVal}
                    onClick={() =>
                      void runDirect("command", `SET ${quoteRedisArg(name)} ${quoteRedisArg(keyDraft)}`, true)
                    }
                  >
                    <Save size={13} /> 保存 (SET)
                  </button>
                )}
              </div>
            </div>
            {decompressedCodec ? (
              <div className="db-ok-box">
                已自动识别并解压 {decompressedCodec.toUpperCase()} 压缩缓存（只读预览，可切换 Hex 查看原始压缩字节）
              </div>
            ) : hasBinaryChars ? (
              <div className="db-redis-binary-hint">
                检测到该 Key 包含二进制/序列化或非 UTF-8 字节，已自动切换为 Hex 视图避免乱码；只读保护已开启以防覆盖损坏原字节。
              </div>
            ) : null}
            {viewMode === "hex" ? (
              <pre className="db-redis-hex">
                {rawBytes ? formatHexBytes(rawBytes) : toHexDump(keyDraft)}
              </pre>
            ) : (
              <textarea
                className="db-redis-editor"
                spellCheck={false}
                readOnly={hasBinaryChars}
                value={viewMode === "json" ? formattedJson : keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
              />
            )}
          </div>
        )}
      </div>
    );
  }

  // Redis CLI Command console or MongoDB Document browser
  const choices = redis
    ? { command: "命令", match: "MATCH 前缀" }
    : { find: "查询 (Filter)", insert: "新增文档", replace: "替换文档", delete: "删除文档" };

  async function send() {
    if (!redis) {
      try {
        const json = JSON.parse(value);
        if (["replace", "delete"].includes(action) && !Object.hasOwn(json, "_id")) throw Error("缺少 _id");
      } catch (e) {
        fail(String(e));
        return;
      }
    }
    await runDirect(action, value);
  }

  const rows = page?.columns[0] === "文档" ? page.rows.map((row) => row[0]!) : documents;

  return (
    <>
      <div className="db-tools">
        <SelectField
          label="操作"
          value={action}
          options={Object.entries(choices).map(([value, label]) => ({ value, label }))}
          change={(v) => {
            setAction(v);
            if (v !== "delete" && v !== "replace") edit(v === "match" ? "*" : redis ? "" : "{}");
          }}
        />
        {!redis && rows.length > 0 && (
          <SelectField
            label="选择文档"
            value=""
            options={[
              { value: "", label: "选择文档" },
              ...rows.map((v, i) => ({
                value: String(i),
                label: documentId(v, i),
              })),
            ]}
            change={(k) => {
              if (k) {
                saveDocuments(rows);
                try {
                  edit(JSON.stringify(JSON.parse(rows[+k]), null, 2));
                } catch {
                  edit(rows[+k]);
                  fail("无法解析该文档，已显示原文");
                }
                if (action !== "delete") setAction("replace");
              }
            }}
          />
        )}
        {redis && (
          <input
            aria-label="Redis 参数"
            disabled={busy}
            value={value}
            placeholder={action === "match" ? "例如：user:*" : "例如：SET key value 或 INFO"}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && value.trim()) {
                e.preventDefault();
                if (action === "match") void send();
                else confirm(true);
              }
            }}
          />
        )}
        {!redis && (
          <button
            type="button"
            className="pill"
            onClick={() => {
              try {
                edit(JSON.stringify(JSON.parse(value), null, 2));
                fail("");
              } catch {
                fail("非有效 JSON，无法格式化");
              }
            }}
          >
            格式化 JSON
          </button>
        )}
        <button
          className="pill primary"
          disabled={busy || !value.trim()}
          onClick={() => (["find", "match"].includes(action) ? void send() : confirm(true))}
        >
          执行
        </button>
      </div>
      {!redis && (
        <textarea
          aria-label="JSON"
          rows={6}
          className="mono"
          value={value}
          onChange={(e) => edit(e.target.value)}
        />
      )}
      {pending && (
        <Modal
          title={"确认执行 · " + p.host + ":" + p.port + " / " + p.database + " / " + name}
          dismiss={() => confirm(false)}
        >
          <pre className="command-output">{action + "\n" + value}</pre>
          <footer className="dialog-actions">
            <button type="button" className="pill" data-modal-focus onClick={() => confirm(false)}>
              取消
            </button>
            <button type="button" className="pill danger" onClick={() => void send()}>
              确定
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
