
import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { LoaderCircle, TerminalSquare } from "lucide-react";
import { hasDesktop, message, request } from "./data";
import type { Host, OpenResult, Pane, TerminalEvent } from "./data";
import "@xterm/xterm/css/xterm.css";

type Props = {
  pane: Pane;
  onPath: (id: string, path: string) => void;
  onStatus: (id: string, connected: boolean) => void;
  trust: (host: Host, fingerprint: string) => Promise<boolean>;
};

export function TerminalPane({ pane, onPath, onStatus, trust }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("正在启动终端…");
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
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
      fontFamily: '"JetBrains Mono", "Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: {
        background: "#111620", foreground: "#dee6f3", cursor: "#52e1cd",
        selectionBackground: "#28515d", brightGreen: "#56df97", brightBlue: "#58bdfa",
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new Unicode11Addon());
    terminal.unicode.activeVersion = "11";
    terminal.open(element);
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
          let response = await request<OpenResult>("open_ssh", { ...args, host, events: terminalEvents() });
          if (response.type === "unverified") {
            if (!mounted || !await trust(host, response.fingerprint) || !mounted) {
              if (mounted) setStatus("连接已取消");
              return;
            }
            host.fingerprint = response.fingerprint;
            response = await request<OpenResult>("open_ssh", { ...args, host, events: terminalEvents() });
          }
          if (response.type !== "connected") throw new Error("服务器指纹验证失败");
        } else if (pane.source) {
          await request("split_ssh", { ...args, source: pane.source, container: pane.container ?? null, events: terminalEvents() });
        } else {
          await request("open_local", { ...args, events: terminalEvents() });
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
        if (mounted) setStatus(message(error));
      } finally {
        if (pane.host) pane.host.secret = "";
      }
    }
    void open();
    return () => {
      mounted = false;
      observer.disconnect();
      clearTimeout(resizeTimer);
      stdin.dispose();
      cwd.dispose();
      terminal.dispose();
      if (opened) void request("close_terminal", { id: pane.id });
    };
  }, [pane, onPath, onStatus, trust]);

  return (
    <div className="terminal-pane">
      <div ref={holder} className="terminal-canvas" aria-label="终端" />
      {status && <div className="terminal-status" role="status">
        {status.startsWith("正在") ? <LoaderCircle className="spin" size={17} /> : <TerminalSquare size={17} />}
        <span>{status}</span>
      </div>}
    </div>
  );
}
