import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { LoaderCircle, TerminalSquare } from "lucide-react";
import { hasDesktop, message, request } from "./data";
import type { Auth, Host, OpenResult, Pane, TerminalEvent } from "./data";
import { ActionMenu } from "./ui";
import "@xterm/xterm/css/xterm.css";

const commonCommands = ["ls -la", "pwd", "df -h", "du -sh ", "free -h", "docker ps", "docker logs ", "git status", "git pull", "systemctl status ", "journalctl -u "];

type Props = {
  pane: Pane;
  onPath: (id: string, path: string) => void;
  onStatus: (id: string, connected: boolean) => void;
  trust: (host: Host, fingerprint: string, paneId: string) => Promise<boolean>;
  askCredential: (host: Host, reason: string | null, paneId: string) => Promise<Auth | undefined>;
  onFocus: (id: string) => void;
  notify: (text: string) => void;
  reconnect?: () => void;
  tool?: { action: "search" | "clear" | "paste"; sequence: string; text?: string };
};

export function TerminalPane({ pane, onPath, onStatus, trust, askCredential, onFocus, notify, reconnect, tool }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const finder = useRef<SearchAddon | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState(false);
  const [query, setQuery] = useState("");
  const [matched, setMatched] = useState<boolean>();
  const [closed, setClosed] = useState(false);
  const [prediction, setPrediction] = useState("");
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let active = true;
    const ready = () => { if (active) setFontsReady(true); };
    const timer = setTimeout(ready, 1800);
    void document.fonts.load('13px "JetBrains Mono Variable"').then(ready, ready);
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const [context, setContext] = useState<{ x: number; y: number }>();
  useEffect(() => {
    if (tool?.action === "search") {
      setFind(true);
      findInput.current?.focus();
    } else if (tool?.action === "clear") {
      term.current?.clear();
      term.current?.focus();
    } else if (tool?.action === "paste" && tool.text) {
      term.current?.focus();
      term.current?.paste(tool.text);
    }
  }, [tool]);
  useEffect(() => { if (find) findInput.current?.focus(); }, [find]);
  const [status, setStatus] = useState("正在启动终端…");
  useEffect(() => {
    const element = holder.current;
    if (!element || !fontsReady) return;
    if (!hasDesktop) {
      setStatus("请在 Kavro 桌面应用中打开终端");
      return;
    }
    let mounted = true;
    let opened = false;
    let ended = false;
    let resizeTimer: ReturnType<typeof setTimeout>;
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily: '"JetBrains Mono Variable", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", monospace',
      fontSize: 13,
      fontWeight: 400,
      fontWeightBold: 600,
      letterSpacing: 0,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: {
        background: "#191919", foreground: "#ececec", cursor: "#ececec",
        selectionBackground: "#505050", brightGreen: "#56df97", brightBlue: "#58bdfa",
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new Unicode11Addon());
    term.current = terminal;
    const search = new SearchAddon();
    finder.current = search;
    terminal.loadAddon(search);
    terminal.loadAddon(new WebLinksAddon((event, uri) => {
      event.preventDefault();
      if (/^https?:\/\//i.test(uri)) void openUrl(uri).catch((error) => notify(message(error)));
    }));
    let command: string | undefined;
    let suggestion = "";
    const history: string[] = [];
    function refreshPrediction() {
      suggestion = command && command.length >= 2
        ? [...history, ...commonCommands].find((candidate) => candidate.length > command!.length && candidate.startsWith(command!))?.slice(command.length) ?? ""
        : "";
      setPrediction(suggestion);
    }
    const prompt = terminal.parser.registerOscHandler(133, (data) => {
      if (data !== "kavro-prompt") return false;
      command = "";
      refreshPrediction();
      return true;
    });
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type === "keydown" && event.key === "ArrowRight" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && suggestion) {
        event.preventDefault();
        terminal.input(suggestion, true);
        return false;
      }
      if (event.type === "keydown" && event.key === "Escape" && suggestion) {
        command = undefined;
        refreshPrediction();
      }
      if (event.type === "keydown" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFind(true);
        findInput.current?.focus();
        return false;
      }
      return true;
    });
    terminal.unicode.activeVersion = "11";
    terminal.open(element);
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      terminal.loadAddon(webgl);
    } catch {
      // The DOM renderer remains available on software-only WebViews.
    }
    fit.fit();

    const cwd = terminal.parser.registerOscHandler(7, (data) => {
      if (!pane.host && !pane.source) return false;
      try {
        const url = new URL(data);
        if (url.protocol === "file:") onPath(pane.id, decodeURIComponent(url.pathname));
      } catch {
        return false;
      }
      return true;
    });
    let input = Promise.resolve();
    const stdin = terminal.onData((data) => {
      if (!opened || ended) return;
      if (command !== undefined) {
        if (data === "\r" && command.trim() && !/(password|secret|token|passphrase)/i.test(command)) {
          history.unshift(command);
          if (history.length > 100) history.pop();
        }
        if (data === "\x7f") command = command.slice(0, -1);
        else if (/^[ -~]+$/.test(data) && command.length + data.length <= 512) command += data;
        else command = undefined;
        refreshPrediction();
      }
      input = input.then(async () => {
        if (mounted && !ended) await request("terminal_input", { id: pane.id, data });
      }).catch((error) => { if (mounted) setStatus(message(error)); });
    });
    const observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!mounted || !element.clientWidth || !element.clientHeight) return;
        fit.fit();
        if (opened && !ended) {
          void request("terminal_resize", { id: pane.id, cols: terminal.cols, rows: terminal.rows }).catch(() => undefined);
        }
      }, 55);
    });
    observer.observe(element);

    function terminalEvents() {
      const events = new Channel<TerminalEvent>();
      events.onmessage = (event) => {
        if (!mounted) return;
        if (event.type === "output") terminal.write(Uint8Array.from(event.bytes));
        else {
          ended = true;
          setClosed(true);
          setPrediction("");
          terminal.write("\r\n\x1b[90m[会话已结束]\x1b[0m\r\n");
          onStatus(pane.id, false);
          void request("close_terminal", { id: pane.id });
        }
      };
      return events;
    }

    async function open() {
      const args = { id: pane.id, cols: terminal.cols, rows: terminal.rows };
      try {
        if (pane.host) {
          const host = { ...pane.host };
          let response: OpenResult | undefined;
          while (mounted) {
            response = await request<OpenResult>("open_ssh", { ...args, host, events: terminalEvents() });
            if (response.type === "connected") {
              if (response.credentialWarning && mounted) notify(response.credentialWarning);
              break;
            }
            if (!mounted) return;
            if (response.type === "unverified") {
              if (!await trust(host, response.fingerprint, pane.id)) {
                if (mounted) { setStatus("连接已取消"); setClosed(true); onStatus(pane.id, false); }
                return;
              }
              host.fingerprint = response.fingerprint;
            } else {
              const auth = await askCredential(host, response.reason, pane.id);
              if (!auth) {
                if (mounted) { setStatus("连接已取消"); setClosed(true); onStatus(pane.id, false); }
                return;
              }
              Object.assign(host, auth);
            }
          }
          if (!mounted && response?.type !== "connected") return;
        } else {
          await request("split_ssh", { ...args, source: pane.source, container: pane.container ?? null, events: terminalEvents() });
        }
        opened = true;
        if (!mounted) {
          void request("close_terminal", { id: pane.id });
          return;
        }
        setStatus("");
        if (!ended) onStatus(pane.id, true);
        if (element?.offsetWidth) terminal.focus();
      } catch (error) {
        if (mounted) { setStatus(message(error)); setClosed(true); onStatus(pane.id, false); }
      } finally {
        if (pane.host) delete pane.host.secret;
      }
    }
    void open();
    return () => {
      mounted = false;
      observer.disconnect();
      clearTimeout(resizeTimer);
      stdin.dispose();
      cwd.dispose();
      prompt.dispose();
      terminal.dispose();
      term.current = null;
      finder.current = null;
      if (opened) void request("close_terminal", { id: pane.id });
    };
  }, [pane, onPath, onStatus, trust, askCredential, notify, fontsReady]);

  function search(value: string, backwards = false) {
    if (!value) {
      finder.current?.clearDecorations();
      setMatched(undefined);
      return;
    }
    setMatched(backwards ? finder.current?.findPrevious(value) : finder.current?.findNext(value));
  }
  function hideSearch() {
    setFind(false);
    finder.current?.clearDecorations();
    term.current?.focus();
  }
  return (
    <div className="terminal-pane" onFocusCapture={() => onFocus(pane.id)} onPointerDown={() => onFocus(pane.id)}>
      <div ref={holder} className="terminal-canvas" aria-label="终端" onContextMenu={(event) => {
        event.preventDefault();
        setContext({ x: event.clientX, y: event.clientY });
      }} />
      {prediction && <div className="terminal-prediction"><code>{prediction}</code><kbd>→</kbd></div>}
      <ActionMenu label="终端操作" contextOnly context={context} restoreFocus={() => term.current?.focus()} items={[
        { label: "复制", disabled: !term.current?.hasSelection(), action: () => {
          const selection = term.current?.getSelection();
          if (selection) void writeText(selection).catch((error) => notify(message(error)));
        } },
        { label: "粘贴", disabled: closed, action: () => {
          void readText().then((value) => term.current?.paste(value)).catch((error) => notify(message(error)));
        } },
        { label: "全选", action: () => term.current?.selectAll() },
        { label: "查找", action: () => { setFind(true); findInput.current?.focus(); } },
        { label: "清屏", action: () => term.current?.clear() },
      ]} />
      {find && <form className="terminal-find" onSubmit={(event) => { event.preventDefault(); search(query); }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); hideSearch(); } }}>
        <input ref={findInput} aria-label="查找终端内容" placeholder="查找终端内容" value={query}
          onChange={(event) => { setQuery(event.target.value); search(event.target.value); }} />
        {matched === false && <span role="status">无匹配</span>}
        <button type="button" className="icon" aria-label="查找上一处" onClick={() => search(query, true)}>↑</button>
        <button className="icon" aria-label="查找下一处">↓</button>
        <button type="button" className="icon" aria-label="关闭查找" onClick={hideSearch}>×</button>
      </form>}
      {(status || (closed && reconnect)) && <div className="terminal-status" role="status">
        {status.startsWith("正在") ? <LoaderCircle className="spin" size={17} /> : <TerminalSquare size={17} />}
        <span>{status || "SSH 会话已断开"}</span>
        {closed && reconnect && <button className="pill primary" onClick={reconnect}>重新连接</button>}
      </div>}
    </div>
  );
}
