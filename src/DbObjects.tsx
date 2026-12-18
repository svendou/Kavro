import { useState } from "react";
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
  const [pending, confirm] = useState(false),
    [busy, wait] = useState(false);
  const [documents, saveDocuments] = useState<string[]>([]);
  const choices = redis
    ? { command: "命令", match: "MATCH" }
    : { find: "查询", insert: "新增", replace: "替换", delete: "删除" };
  async function send() {
    wait(true);
    confirm(false);
    fail("");
    try {
      if (!redis) {
        const json = JSON.parse(value);
        if (["replace", "delete"].includes(action) && !Object.hasOwn(json, "_id")) throw Error("缺少 _id");
      }
      const result = await request<Page>("database_document", {
        profile: wire(p),
        object: name,
        action,
        value,
      });
      show(result);
      if (action === "command") await refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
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
            onChange={(e) => edit(e.target.value)}
          />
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
            <button className="pill danger" onClick={() => void send()}>
              确定
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
