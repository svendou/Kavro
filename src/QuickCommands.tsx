import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Plus } from "lucide-react";
import { id } from "./data";
import { updateConfig } from "./settings";
import { IconButton } from "./ui";

type Command = { id: string; name: string; text: string };
const prefix = "kavro-command:";
const readCommands = () => Object.keys(localStorage)
  .filter((key) => key.startsWith(prefix))
  .map((key) => JSON.parse(localStorage.getItem(key) ?? "null") as Command | null)
  .filter((value): value is Command => value !== null);

function shellInput(text: string) {
  if (!text.includes("\n")) return text;
  const lines = text.split("\n").map((line) => "'" + line.replaceAll("'", "'\\''") + "'");
  return "bash -c \"$(printf '%s\\n' " + lines.join(" ") + ")\"";
}

export function QuickCommands({ connected, insert }: { connected: boolean; insert: (text: string) => void }) {
  const [commands, setCommands] = useState(readCommands);
  const [editing, setEditing] = useState<Command>();
  const [error, setError] = useState("");
  useEffect(() => {
    function sync(event: Event) {
      if (!(event instanceof StorageEvent) || !event.key || event.key.startsWith(prefix)) setCommands(readCommands());
    }
    window.addEventListener("storage", sync);
    window.addEventListener("kavro-commands", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("kavro-commands", sync);
    };
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const text = String(data.get("text") ?? "").replace(/\r\n?/g, "\n").trimEnd();
    if (!name || !text.trim() || /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/.test(text)) {
      setError("请输入名称和有效的命令或脚本。");
      return;
    }
    updateConfig({ [prefix + editing.id]: { id: editing.id, name, text } });
    window.dispatchEvent(new Event("kavro-commands"));
    setEditing(undefined);
  }

  return <div className="quick-commands">
    <div className="quick-heading"><strong>命令与脚本</strong><IconButton label="添加快捷指令"
      onClick={() => { setError(""); setEditing({ id: id(), name: "", text: "" }); }}><Plus size={16} /></IconButton></div>
    {editing && <form key={editing.id} className="quick-form" onSubmit={save}>
      <label>名称<input name="name" autoFocus required maxLength={80} defaultValue={editing.name} /></label>
      <label>命令或 Bash 脚本<textarea name="text" rows={5} required maxLength={32000} defaultValue={editing.text} /></label>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="panel-actions">
        {commands.some((command) => command.id === editing.id) && <button type="button" className="pill danger" onClick={() => {
          updateConfig({}, [prefix + editing.id]);
          window.dispatchEvent(new Event("kavro-commands"));
          setEditing(undefined);
        }}>删除</button>}
        <button type="button" className="pill" onClick={() => setEditing(undefined)}>取消</button>
        <button className="pill primary" type="submit">保存</button>
      </div>
    </form>}
    {!commands.length && !editing && <p className="quick-empty muted">保存经常使用的命令或脚本</p>}
    {commands.map((command) => <div className="quick-row" key={command.id}>
      <div><strong title={command.name}>{command.name}</strong><code title={command.text}>{command.text.split("\n", 1)[0]}</code></div>
      <button type="button" className="pill" onClick={() => { setError(""); setEditing(command); }}>编辑</button>
      <button type="button" className="pill" disabled={!connected} title={connected ? "填入终端后按 Enter 执行" : "请先连接 SSH 主机"}
        onClick={() => insert(shellInput(command.text))}>填入</button>
    </div>)}
  </div>;
}
