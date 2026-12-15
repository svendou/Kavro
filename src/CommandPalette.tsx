import { matchRank, searchTerms } from "./workspaceSearch";
import { AppWindow, PanelsTopLeft, ListFilter, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { FileCode2, Search, Server, Zap } from "lucide-react";

import type { Host } from "./data";
import { commandPrefix, readItems } from "./shortcuts";
import type { Command } from "./shortcuts";
import { Modal } from "./ui";

export function CommandPalette({ hosts, dismiss, connect, openCommand, sessions, actions }: {
  sessions: { id: string; name: string; detail: string; select: () => void }[];
  actions: { name: string; select: () => void }[];
  hosts: Host[]; dismiss: () => void; connect: (host: Host) => void; openCommand: (command: Command) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [commands] = useState(() => readItems<Command>(commandPrefix).filter((command) => typeof command.text === "string"));
  const resultsId = useId();
  const [scope, setScope] = useState("全部");
  const terms = searchTerms(query);
  const items = [
    ...sessions.map(item => ({ ...item, key: "session-" + item.id, kind: "会话", icon: AppWindow,
      detail: "切换 · " + (item.detail || item.name) })),
    ...actions.map(item => ({ ...item, key: "action-" + item.name, kind: "操作", icon: SlidersHorizontal, detail: "操作" })),
    ...hosts.map(host => ({
      key: "host-" + host.id, kind: "主机", note: host.note ?? "", name: host.name, detail: host.username + "@" + host.hostname + ":" + host.port,
      icon: Server, select: () => connect(host),
    })),
    ...commands.map(command => ({
      key: "command-" + command.id, kind: "指令", name: command.name, detail: command.scriptType ? "脚本" : "快捷指令",
      icon: command.scriptType ? FileCode2 : Zap, select: () => openCommand(command),
    })),
  ];
  const results = items.filter(item => scope === "全部" || item.kind === scope)
    .map(item => ({ ...item, rank: matchRank(terms, item.name, item.detail, item.kind, "note" in item && typeof item.note === "string" ? item.note : "") }))
    .filter(item => Number.isFinite(item.rank)).sort((a, b) => a.rank - b.rank);
  const current = Math.max(0, Math.min(active, results.length - 1));
  useEffect(() => {
    document.getElementById(resultsId + "-" + current)?.scrollIntoView({ block: "nearest" });
  }, [resultsId, current, scope, query]);
  const choose = (index: number) => {
    const item = results[index];
    if (!item) return;
    dismiss();
    item.select();
  };

  return <Modal title="命令面板" size="medium" dismiss={dismiss} dismissOnBackdrop>
    <div className="command-palette">
      <label className="asset-filter"><Search size={17} />
        <input aria-label="搜索会话、主机、指令和操作" placeholder="搜索会话、主机、指令和操作" autoComplete="off" data-modal-focus
          role="combobox" aria-autocomplete="list" aria-expanded={Boolean(results.length)}
          aria-controls={resultsId} aria-activedescendant={results.length ? resultsId + "-" + current : undefined}
          value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === "Enter") { event.preventDefault(); choose(current); return; }
            if (event.key === "PageUp" || event.key === "PageDown") {
              event.preventDefault();
              setActive(Math.min(results.length - 1, Math.max(0, current + (event.key === "PageUp" ? -8 : 8))));
              return;
            }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const next = (current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setActive(next);

          }} />
      </label>
      <nav className="workspace-scopes" aria-label="搜索分类">
        {([["全部", ListFilter], ["会话", PanelsTopLeft], ["主机", Server], ["指令", Zap], ["操作", SlidersHorizontal]] as const)
          .map(([label, Icon]) => <button type="button" key={label} aria-pressed={scope === label}
            onClick={event => {
              setScope(label);
              setActive(0);
              event.currentTarget.closest(".command-palette")?.querySelector("input")?.focus();
            }}><Icon size={14} />{label}</button>)}
        <span role="status">{results.length} 项</span>
      </nav>
      <div id={resultsId} role="listbox" aria-label="搜索结果" className="command-palette-results" hidden={!results.length}>
        {results.map(({ key, name, icon: Icon, detail }, index) => <div key={key} role="option"
          id={resultsId + "-" + index} aria-selected={index === current} className="command-palette-option"
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
          <Icon size={16} aria-hidden="true" /><strong>{name}</strong><span className={key.startsWith("host-") ? "mono" : undefined}>{detail}</span>
        </div>)}
      </div>
      {!results.length && <p className="muted" role="status">没有匹配结果</p>}
    </div>
  </Modal>;
}
