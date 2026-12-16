import { useEffect, useState } from "react";
import { bytes, id, message, request, type Directory, type Entry } from "./data";
import { Modal } from "./ui";

export type Tool = { mode: "批量重命名" | "目录大小" | "比较同名文件"; entries: Entry[]; directory: Directory; peer?: Directory; session: string | null };

export function FileTools({ tool, close, refresh }: { tool: Tool; close: () => void; refresh: () => void }) {
  const { directory, peer, session, mode } = tool;
  const [pending, setPending] = useState(tool.entries);
  const [prefix, setPrefix] = useState("");
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  const [errors, setErrors] = useState<Record<string,string>>({});
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState("统计中…");
  useEffect(() => {
    if (mode !== "目录大小") return;
    const token = id();
    let active = true;
    void request<[number,number][]>("folder_sizes", { id: session, token, sources: [{ directory: directory.path, name: tool.entries[0].name }] })
      .then(([[count,total]]) => setSize(count + " 个文件 · " + bytes(total)), e => setSize(message(e)))
      .finally(() => { active = false; });
    return () => { if (active) void request("cancel_transfer", { token }).catch(() => {}); };
  }, [tool, directory, session, mode]);
  const reserved = new Set(directory.entries.map(e => e.name));
  const plan = pending.map(({ name }) => {
    const next = prefix + (find ? name.split(find).join(replacement) : name);
    const invalid = !next || /[\\/\0]/.test(next) || next === "." || next === ".." || (next !== name && reserved.has(next));
    reserved.add(next);
    return { name, next, invalid };
  });
  async function rename() {
    setBusy(true);
    const failed = new Map<string,string>();
    for (const { name, next } of plan) {
      if (name === next) continue;
      try {
        await request("change_file", { id: session, directory: directory.path, change: { action: "rename", name, next } });
      } catch (e) { failed.set(name, message(e)); }
    }
    refresh();
    setBusy(false);
    if (!failed.size) return close();
    setPending(pending.filter(e => failed.has(e.name)));
    setErrors(Object.fromEntries(failed));
  }
  const peers = new Map(peer?.entries.map(e => [e.name,e]));
  return <Modal title={mode} dismiss={() => { if (!busy) close(); }}>
    <div className="dialog-content file-conflict" style={{overflow:"auto",maxHeight:"60vh",overflowWrap:"anywhere"}}>
      {mode === "目录大小" ? <p role="status">{pending[0].name} · {size}</p> : mode === "比较同名文件" ?
        pending.map(e => {
          const other = peers.get(e.name);
          return <p key={e.name}>{e.name} · {!other ? "另一栏不存在" : other.dir !== e.dir ? "类型不同" : e.dir ? "两侧都是目录" :
            e.bytes == null || other.bytes == null ? "大小未知" : e.bytes !== other.bytes ? bytes(e.bytes) + " ↔ " + bytes(other.bytes) :
            e.modified == null || other.modified == null ? "大小相同，时间未知" : e.modified === other.modified ? "大小和时间相同" : "大小相同，时间不同"}</p>;
        }) : <>
          <fieldset disabled={busy}>
            <label>前缀<input value={prefix} onChange={e => setPrefix(e.target.value)} /></label>
            <label>查找<input value={find} onChange={e => setFind(e.target.value)} /></label>
            <label>替换为<input value={replacement} onChange={e => setReplacement(e.target.value)} /></label>
          </fieldset>
          {plan.map(p => <p key={p.name}>{p.name} → {p.next} <span className="inline-error">{p.invalid ? "名称无效或冲突" : Object.hasOwn(errors,p.name) ? errors[p.name] : ""}</span></p>)}
        </>}
    </div>
    <footer className="dialog-actions"><button className="pill" disabled={busy} onClick={close}>关闭</button>
      {mode === "批量重命名" && <button className="pill" disabled={busy || plan.some(p => p.invalid) || plan.every(p => p.name === p.next)} onClick={rename}>{busy ? "执行中…" : "确认重命名"}</button>}
    </footer>
  </Modal>;
}
