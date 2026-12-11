import { useId, useState } from "react";
import { FileCode2, Search, Server, Zap } from "lucide-react";

import type { Host } from "./data";
import { commandPrefix, readItems } from "./shortcuts";
import type { Command } from "./shortcuts";
import { Modal } from "./ui";

export function CommandPalette({ hosts, dismiss, connect, openCommand }: {
  hosts: Host[]; dismiss: () => void; connect: (host: Host) => void; openCommand: (command: Command) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [commands] = useState(() => readItems<Command>(commandPrefix).filter((command) => typeof command.text === "string"));
  const resultsId = useId();
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = (...fields: string[]) => terms.every((term) => fields.some((field) => field.toLocaleLowerCase().includes(term)));
  const results = [
    ...hosts.filter((host) => matches(host.name, host.hostname, host.username)).map((host) => ({
      key: "host-" + host.id, name: host.name, detail: host.username + "@" + host.hostname, icon: Server,
      select: () => connect(host),
    })),
    ...commands.filter((command) => matches(command.name)).map((command) => ({
      key: "command-" + command.id, name: command.name, detail: command.scriptType ? "脚本" : "快捷指令",
      icon: command.scriptType ? FileCode2 : Zap, select: () => openCommand(command),
    })),
  ];
  const choose = (index: number) => {
    const item = results[index];
    if (!item) return;
    dismiss();
    item.select();
  };

  return <Modal title="命令面板" size="medium" dismiss={dismiss} dismissOnBackdrop>
    <div className="command-palette">
      <label className="asset-filter"><Search size={17} />
        <input aria-label="搜索主机、快捷指令和脚本" placeholder="搜索主机、快捷指令和脚本" autoComplete="off" data-modal-focus
          role="combobox" aria-autocomplete="list" aria-expanded={Boolean(results.length)}
          aria-controls={resultsId} aria-activedescendant={results.length ? resultsId + "-" + active : undefined}
          value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === "Enter") { event.preventDefault(); choose(active); return; }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const next = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setActive(next);
            document.getElementById(resultsId + "-" + next)?.scrollIntoView({ block: "nearest" });
          }} />
      </label>
      <div id={resultsId} role="listbox" aria-label="搜索结果" className="command-palette-results" hidden={!results.length}>
        {results.map(({ key, name, icon: Icon, detail }, index) => <div key={key} role="option"
          id={resultsId + "-" + index} aria-selected={index === active} className="command-palette-option"
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
          <Icon size={16} aria-hidden="true" /><strong>{name}</strong><span className={key.startsWith("host-") ? "mono" : undefined}>{detail}</span>
        </div>)}
      </div>
      {!results.length && <p className="muted" role="status">没有匹配的主机或快捷指令</p>}
    </div>
  </Modal>;
}
