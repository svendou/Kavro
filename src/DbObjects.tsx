import { useMemo, useState } from "react";
import { Modal, SelectField } from "./ui";
import { request } from "./data";
import { wire, type Target, type Page } from "./dbClient";
import { driver } from "./dbProfiles";

function documentId(value: string, index: number) {
  try {
    return JSON.stringify(JSON.parse(value)?._id) ?? String(index + 1);
  } catch {
    return "无效文档 " + (index + 1);
  }
}

export function DbObjects({
  p,
  name,
  page,
  show,
  refresh,
  fail,
}: {
  p: Target;
  name: string;
  page?: Page;
  show: (r: Page) => void;
  refresh: () => Promise<unknown>;
  fail: (msg: string) => void;
}) {
  const redis = driver(p.engine) === "Redis";
  const [value, edit] = useState(redis ? "" : "{}");
  const [action, setAction] = useState(redis ? "command" : "find");
  const [ttlDraft, setTtlDraft] = useState("");
  const [pending, confirm] = useState(false),
    [busy, wait] = useState(false);
  const [documents, saveDocuments] = useState<string[]>([]);
  const choices = redis
    ? { command: "命令", match: "MATCH 前缀" }
    : { find: "查询 (Filter)", insert: "新增文档", replace: "替换文档", delete: "删除文档" };

  const redisNamespaces = useMemo(() => {
    if (!redis || !page?.rows.length) return [] as { prefix: string; count: number }[];
    const counts = new Map<string, number>();
    for (const r of page.rows) {
      const k = r[0] ?? "";
      const idx = k.indexOf(":");
      const prefix = idx > 0 ? k.slice(0, idx) + ":*" : "(root)";
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([prefix, count]) => ({ prefix, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [redis, page]);

  async function runDirect(act: string, val: string) {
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
      show(result);
      if (act === "command") await refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }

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
          <>
            <input
              aria-label="Redis 参数"
              disabled={busy}
              value={value}
              placeholder={action === "match" ? "例如：user:*" : "例如：GET key 或 SET key val"}
              onChange={(e) => edit(e.target.value)}
            />
            {name && name !== "Redis 命令" && (
              <>
                <button
                  type="button"
                  className="pill"
                  disabled={busy}
                  onClick={() => void runDirect("command", `TYPE ${name}`)}
                >
                  TYPE
                </button>
                <button
                  type="button"
                  className="pill"
                  disabled={busy}
                  onClick={() => void runDirect("command", `TTL ${name}`)}
                >
                  TTL
                </button>
                <input
                  style={{ width: 84 }}
                  placeholder="TTL(秒)"
                  value={ttlDraft}
                  onChange={(e) => setTtlDraft(e.target.value.replace(/[^\d-]/g, ""))}
                />
                <button
                  type="button"
                  className="pill"
                  disabled={busy || !ttlDraft}
                  onClick={() =>
                    void runDirect(
                      "command",
                      ttlDraft === "-1" ? `PERSIST ${name}` : `EXPIRE ${name} ${ttlDraft}`,
                    )
                  }
                >
                  设置 TTL
                </button>
              </>
            )}
          </>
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
      {redis && redisNamespaces.length > 1 && (
        <div className="db-redis-ns">
          {redisNamespaces.map((ns) => (
            <button
              key={ns.prefix}
              type="button"
              className="pill"
              onClick={() => {
                setAction("match");
                const pat = ns.prefix === "(root)" ? "*" : ns.prefix;
                edit(pat);
                void runDirect("match", pat);
              }}
            >
              {ns.prefix} ({ns.count})
            </button>
          ))}
        </div>
      )}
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
