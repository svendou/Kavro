import { useEffect, useId, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { quoteCommandArgument } from "./commandParameters";
import { runnableShortcuts, shortcutSuggestions } from "./QuickCommands";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { FileCode2, LoaderCircle, TerminalSquare } from "lucide-react";
import { hasDesktop, message, request } from "./data";
import type { Auth, Connection, Host, OpenResult, Pane, TerminalEvent } from "./data";
import { ActionMenu } from "./ui";
import { isMac, palettes, terminalFonts } from "./preferences";
import type { Preferences } from "./preferences";
import "@xterm/xterm/css/xterm.css";

let bellAudio: AudioContext | undefined;
function playBell() {
  try {
    const audio = bellAudio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 740;
    volume.gain.value = 0.055;
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.09);
  } catch { /* Audio availability depends on the host WebView. */ }
}

const recentCommands = new Map<string, string[]>();
const repeatableCommands = /^(?:pwd|ls(?: -[a-zA-Z]+)?|df(?: -h)?|free(?: -h)?|git (?:status|log --oneline)|docker (?:ps(?: -a)?|images))$/;
const commonCommands = ["ls -la", "pwd", "df -h", "du -sh ", "free -h", "docker ps", "docker logs ", "git status", "git pull", "systemctl status ", "journalctl -u "];

export type BroadcastInput = { kind: "keys" | "paste"; text: string };

// The xterm 5.5 public onData event mixes user input and protocol replies.
// Its core signals user input synchronously before the corresponding data event.
function onXtermUserInput(terminal: Terminal, listener: () => void) {
  type InputOrigin = { onUserInput?: (handler: () => void) => { dispose: () => void } };
  const { _core } = terminal as unknown as { _core?: { coreService?: InputOrigin } };
  return _core?.coreService?.onUserInput?.(listener);
}

type Props = {
  pane: Pane;
  autoFocus: boolean;
  preferences: Preferences;
  zoom: (delta: number) => void;
  onPath: (id: string, path: string) => void;
  onStatus: (id: string, connected: boolean) => void;
  onExit: (id: string) => void;
  onScriptPick: (id: string) => void;
  trust: (host: Host, fingerprint: string, paneId: string, changed?: boolean) => Promise<boolean>;
  saveTrust: (host: Host, fingerprint?: string) => void;
  askCredential: (host: Host, reason: string | null, paneId: string) => Promise<Auth | undefined>;
  onFocus: (id: string) => void;
  notify: (text: string) => void;
  retry: number;
  onReconnected: () => void;
  reconnect?: (automatic?: boolean) => void;
  registerBroadcastReceiver: (id: string, receive: (input: BroadcastInput) => void) => () => void;
  forwardTerminalInput: (source: string, input: BroadcastInput) => void;
  tool?: { action: "search" | "clear" | "paste" | "focus"; sequence: string; text?: string; execute?: boolean };
};

export function TerminalPane({ pane, autoFocus, preferences, zoom, onPath, onStatus, onExit, trust, saveTrust, askCredential, onFocus, notify, reconnect, retry, onReconnected, tool, registerBroadcastReceiver, forwardTerminalInput, onScriptPick }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef(autoFocus);
  focusOnOpen.current = autoFocus;
  const term = useRef<Terminal | null>(null);
  const pasteInput = useRef<(text: string, broadcast: boolean, execute?: boolean) => void>(undefined);
  function pasteClipboard() {
    const paste = pasteInput.current;
    void readText().then((value) => { if (paste === pasteInput.current) paste?.(value, true); })
      .catch((error) => notify(message(error)));
  }
  const webglAddon = useRef<WebglAddon | undefined>(undefined);
  const refit = useRef<() => void>(undefined);
  const currentPreferences = useRef(preferences);
  currentPreferences.current = preferences;
  const finder = useRef<SearchAddon | null>(null);
  const scriptSearch = useRef<HTMLInputElement>(null);
  const composingScriptQuery = useRef(false);
  const scriptListId = useId();
  const [scriptPicker, setScriptPicker] = useState<{ query: string; items: ReturnType<typeof runnableShortcuts>; index: number }>();
  const pickerOpen = Boolean(scriptPicker);
  const scriptMatches = scriptPicker?.items.filter((item) => item.name.toLocaleLowerCase().includes(scriptPicker.query.toLocaleLowerCase())) ?? [];
  useEffect(() => { if (pickerOpen) scriptSearch.current?.focus(); }, [pickerOpen]);
  useEffect(() => { if (!autoFocus) setScriptPicker(undefined); }, [autoFocus]);
  useEffect(() => {
    if (scriptPicker) document.getElementById(scriptListId + "-" + scriptPicker.index)?.scrollIntoView({ block: "nearest" });
  }, [scriptListId, scriptPicker]);
  function updateScriptQuery(query: string) {
    if (!scriptPicker) return;
    if (!composingScriptQuery.current && !scriptPicker.items.some((item) => item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))) {
      closeScriptPicker();
    } else setScriptPicker({ ...scriptPicker, query, index: 0 });
  }
  function closeScriptPicker(id?: string) {
    composingScriptQuery.current = false;
    setScriptPicker(undefined);
    term.current?.focus();
    if (id) onScriptPick(id);
  }
  const findInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState(false);
  const [query, setQuery] = useState("");
  const [matched, setMatched] = useState<boolean>();
  const [closed, setClosed] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [cancelledRetry, setCancelledRetry] = useState(false);
  const [retryIn, setRetryIn] = useState(0);
  const retryAction = useRef(reconnect);
  retryAction.current = reconnect;
  const [prediction, setPrediction] = useState<{ text: string; left: number; top: number; rowHeight: number; maxWidth: number }>();
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let active = true;
    const ready = () => { if (active) setFontsReady(true); };
    const timer = setTimeout(ready, 1800);
    void document.fonts.load(`13px ${terminalFonts[currentPreferences.current.terminalFont].split(",")[0]}`).then(ready, ready);
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const [context, setContext] = useState<{ x: number; y: number }>();
  useEffect(() => {
    if (tool?.action === "search") {
      setFind((open) => {
        if (open) queueMicrotask(() => {
          finder.current?.clearDecorations();
          term.current?.focus();
        });
        return !open;
      });
    } else if (tool?.action === "focus") {
      term.current?.focus();
    } else if (tool?.action === "clear") {
      term.current?.clear();
      term.current?.focus();
    } else if (tool?.action === "paste" && tool.text) {
      const terminal = term.current;
      if (!terminal) return;
      terminal.focus();
      const text = tool.text;
      pasteInput.current?.(text.includes("\n") && !terminal.modes.bracketedPasteMode
        ? "eval " + quoteCommandArgument(text) : text, false, tool.execute);
    }
  }, [tool]);
  useEffect(() => { if (find) { findInput.current?.focus(); search(query); } }, [find]);
  const [status, setStatus] = useState("正在启动终端…");
  useEffect(() => {
    const terminal = term.current;
    if (!terminal) return;
    terminal.options.theme = palettes[preferences.terminalPalette].terminal;
    terminal.options.cursorStyle = preferences.terminal.cursorStyle;
    terminal.options.cursorBlink = preferences.terminal.cursorBlink;
    terminal.options.scrollback = preferences.terminal.scrollback;
    const font = terminalFonts[preferences.terminalFont];
    if (terminal.options.fontSize !== preferences.size || terminal.options.fontFamily !== font) {
      terminal.options.fontSize = preferences.size;
      refit.current?.();
      if (terminal.options.fontFamily !== font) {
        const updateFont = () => {
          if (term.current !== terminal || terminalFonts[currentPreferences.current.terminalFont] !== font) return;
          terminal.options.fontFamily = font;
          refit.current?.();
        };
        void document.fonts.load(`${preferences.size}px ${font.split(",")[0]}`).then(updateFont, updateFont);
      }
    }
    if (!preferences.suggest) setPrediction(undefined);
  }, [preferences]);
  useEffect(() => {
    const element = holder.current;
    if (!element || !preferences.wheelZoom) return;
    let last = 0;
    function wheel(event: WheelEvent) {
      if (!(isMac ? event.metaKey : event.ctrlKey) || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      if (performance.now() - last < 65) return;
      last = performance.now();
      zoom(event.deltaY < 0 ? 1 : -1);
    }
    element.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => element.removeEventListener("wheel", wheel, true);
  }, [preferences.wheelZoom, zoom]);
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
    const options = currentPreferences.current;
    const terminal = new Terminal({
      allowProposedApi: true,
      minimumContrastRatio: 4.5,
      cursorBlink: options.terminal.cursorBlink,
      rightClickSelectsWord: false,
      cursorStyle: options.terminal.cursorStyle,
      fontFamily: document.fonts.check("13px " + terminalFonts[options.terminalFont].split(",")[0])
        ? terminalFonts[options.terminalFont] : terminalFonts.system,
      fontSize: options.size,
      fontWeight: 400,
      fontWeightBold: 600,
      letterSpacing: 0,
      lineHeight: 1.25,
      scrollback: options.terminal.scrollback,
      theme: palettes[options.terminalPalette].terminal,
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
    let recovering = false;
    let predictionVisible = false;
    const history: string[] = [];
    const historyKey = pane.host?.id;
    let favorites = shortcutSuggestions();
    const updateSuggestions = () => { favorites = shortcutSuggestions(); };
    for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.addEventListener(event, updateSuggestions);
    let inputCell: { x: number; y: number } | undefined;
    const cursorLayout = terminal.onScroll(() => positionPrediction());
    function positionPrediction() {
      predictionVisible = false;
      const screen = terminal.element?.querySelector<HTMLElement>(".xterm-screen");
      if (!currentPreferences.current.suggest || !suggestion || !screen || !terminal.cols || !terminal.rows || !screen.clientWidth) {
        setPrediction(undefined);
        return;
      }
      const bounds = screen.getBoundingClientRect();
      const frame = element?.parentElement?.getBoundingClientRect();
      if (!frame || terminal.buffer.active.type !== "normal") { setPrediction(undefined); return; }
      const buffer = terminal.buffer.active;
      const cursorX = buffer.cursorX;
      const cursorRow = buffer.baseY + buffer.cursorY;
      const cursorY = cursorRow - buffer.viewportY;
      if (!inputCell || command === undefined || cursorRow !== inputCell.y || cursorX !== inputCell.x + command.length
        || buffer.getLine(cursorRow)?.translateToString(false, inputCell.x, cursorX) !== command) {
        setPrediction(undefined);
        return;
      }
      if (cursorX >= terminal.cols - 1 || cursorY < 0 || cursorY >= terminal.rows || buffer.viewportY !== buffer.baseY) {
        setPrediction(undefined);
        return;
      }
      predictionVisible = true;
      setPrediction({
        text: suggestion.slice(0, terminal.cols - cursorX),
        left: bounds.left - frame.left + cursorX * bounds.width / terminal.cols,
        top: bounds.top - frame.top + cursorY * bounds.height / terminal.rows,
        rowHeight: bounds.height / terminal.rows,
        maxWidth: bounds.width * (terminal.cols - cursorX) / terminal.cols,
      });
    }
    const predictionLayout = terminal.onWriteParsed(() => {
      if (recovering && inputCell) {
        const buffer = terminal.buffer.active;
        const row = buffer.cursorY + buffer.baseY;
        const line = buffer.getLine(row);
        if (row !== inputCell.y || buffer.cursorX < inputCell.x || buffer.type !== "normal") {
          recovering = false;
        } else if (!line?.translateToString(true, buffer.cursorX).trim()) {
          const echoed = line?.translateToString(false, inputCell.x, buffer.cursorX);
          if (echoed !== undefined && /^[ -~]{0,512}$/.test(echoed)) {
            command = echoed;
            recovering = false;
            refreshPrediction();
            return;
          }
        }
      }
      positionPrediction();
    });
    function refreshPrediction() {
      suggestion = currentPreferences.current.suggest && command && command.length >= 2
        ? [...history, ...(historyKey && currentPreferences.current.terminal.history ? recentCommands.get(historyKey) ?? [] : []), ...favorites, ...commonCommands].find((candidate) => candidate.length > command!.length && candidate.startsWith(command!))?.slice(command.length) ?? ""
        : "";
      positionPrediction();
    }
    const keepClear = terminal.parser.registerCsiHandler({ final: "J" }, (params) =>
      currentPreferences.current.terminal.preserveClear && params[0] === 3);
    const prompt = terminal.parser.registerOscHandler(133, (data) => {
      if (data !== "kavro-prompt") return false;
      command = "";
      recovering = false;
      const buffer = terminal.buffer.active;
      inputCell = { x: buffer.cursorX, y: buffer.cursorY + buffer.baseY };
      refreshPrediction();
      return true;
    });
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type === "keydown" && event.key === "@" && !event.isComposing && !event.metaKey
        && ((!event.ctrlKey && !event.altKey) || event.getModifierState("AltGraph"))
        && opened && !ended && !pane.local && !pane.container) {
        const buffer = terminal.buffer.active;
        const row = buffer.cursorY + buffer.baseY;
        const line = buffer.getLine(row);
        const atMarkedPrompt = command === "" && !recovering && inputCell?.x === buffer.cursorX && inputCell.y === row;
        const atShellPrompt = !inputCell && /[#$%❯>] $/.test(line?.translateToString(false, 0, buffer.cursorX) ?? "")
          && !line?.translateToString(true, buffer.cursorX).trim();
        if (buffer.type === "normal" && buffer.viewportY === buffer.baseY && (atMarkedPrompt || atShellPrompt)) {
          const items = runnableShortcuts();
          if (items.length) {
            event.preventDefault();
            setScriptPicker({ query: "", items, index: 0 });
            return false;
          }
        }
      }
      if (event.type === "keydown" && (event.key === "ArrowRight" || event.key === "Tab") && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && currentPreferences.current.suggest && predictionVisible && suggestion) {
        event.preventDefault();
        terminal.input(suggestion, true);
        return false;
      }
      if (event.type === "keydown" && event.key === "Escape" && suggestion) {
        command = undefined;
        recovering = false;
        refreshPrediction();
      }
      const key = event.key.toLowerCase();
      const clipboardShortcut = /Mac/i.test(navigator.platform) ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey && (event.shiftKey || key === "v" && currentPreferences.current.terminal.ctrlV);
      if (event.type === "keydown" && key === "c" && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey
        && currentPreferences.current.terminal.smartCopy && terminal.hasSelection()) {
        event.preventDefault();
        const selection = terminal.getSelection();
        terminal.clearSelection();
        void writeText(selection).catch((error) => notify(message(error)));
        return false;
      }
      if (!event.altKey && clipboardShortcut && (key === "c" || key === "v")) {
        event.preventDefault();
        if (event.type === "keydown") {
          const selection = key === "c" ? terminal.getSelection() : "";
          if (selection) void writeText(selection).catch((error) => notify(message(error)));
          if (key === "v") pasteClipboard();
        }
        return false;
      }
      return true;
    });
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
    const inputCommand = pane.local ? "local_terminal_input" : "terminal_input";
    const resizeCommand = pane.local ? "local_terminal_resize" : "terminal_resize";
    const closeCommand = pane.local ? "close_local_terminal" : "close_terminal";
    let transmitting = false;
    let queuedInput = "";
    async function flushInput() {
      transmitting = true;
      try {
        while (mounted && !ended && queuedInput) {
          const data = queuedInput;
          queuedInput = "";
          await request(inputCommand, { id: pane.id, data });
        }
      } catch (error) {
        queuedInput = "";
        if (mounted) setStatus(message(error));
      } finally { transmitting = false; }
    }
    function writeInput(data: string) {
      if (!mounted || !opened || ended) return;
      queuedInput += data;
      if (!transmitting) void flushInput();
    }
    let userInput = false;
    let localInput = false;
    const inputOrigin = onXtermUserInput(terminal, () => { userInput = true; });
    const sshTerminal = !pane.local && !pane.container;
    function applyPaste(text: string, broadcast: boolean, execute?: boolean) {
      if (!text || !mounted || !opened || ended) return;
      localInput = true;
      try {
        terminal.paste(text);
        if (execute) terminal.input("\r", true);
      } finally {
        localInput = false;
      }
      if (broadcast && inputOrigin && sshTerminal) forwardTerminalInput(pane.id, { kind: "paste", text });
    }
    pasteInput.current = applyPaste;
    function clipboardPaste(event: ClipboardEvent) {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.stopPropagation();
      applyPaste(event.clipboardData.getData("text/plain"), true);
    }
    element.addEventListener("paste", clipboardPaste, true);
    const unregisterReceiver = sshTerminal && inputOrigin ? registerBroadcastReceiver(pane.id, ({ kind, text }) => {
      if (kind === "paste") applyPaste(text, false);
      else terminal.input(text, false);
    }) : undefined;
    const stdin = terminal.onData((data) => {
      const fromUser = userInput && !localInput;
      userInput = false;
      if (!opened || ended) return;
      if (command !== undefined) {
        if (currentPreferences.current.terminal.history && data === "\r" && command.trim() && !/(password|secret|token|passphrase)/i.test(command)) {
          history.unshift(command);
          if (history.length > 100) history.pop();
          if (historyKey && repeatableCommands.test(command)) {
            const previous = recentCommands.get(historyKey) ?? [];
            recentCommands.set(historyKey, [command, ...previous.filter((entry) => entry !== command)].slice(0, 30));
          }
        }
        if (data === "\x7f") command = command.slice(0, -1);
        else if (/^[ -~]+$/.test(data) && command.length + data.length <= 512) command += data;
        else {
          recovering = data === "\t" || /^\x1b(?:\[|O)[A-DFH]$/.test(data);
          command = undefined;
        }
        refreshPrediction();
      }
      if (data === "\r" || data === "\x03") recovering = false;
      writeInput(data);
      if (fromUser && unregisterReceiver && !/^\x1b\[(?:M|<\d+;\d+;\d+[Mm])/.test(data)) {
        forwardTerminalInput(pane.id, { kind: "keys", text: data });
      }
    });
    function scheduleFit() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (mounted && element?.clientWidth && element.clientHeight) {
          fit.fit();
          positionPrediction();
        }
      }, 55);
    }
    refit.current = scheduleFit;
    let resizePending = false;
    let nextSize: { cols: number; rows: number } | undefined;
    function sendResize(cols: number, rows: number) {
      nextSize = { cols, rows };
      if (opened && !ended && !resizePending) void flushResize();
    }
    async function flushResize() {
      resizePending = true;
      try {
        while (mounted && !ended && nextSize) {
          const size = nextSize;
          nextSize = undefined;
          await request(resizeCommand, { id: pane.id, ...size });
        }
      } catch { nextSize = undefined; }
      finally { resizePending = false; }
    }
    const resize = terminal.onResize(({ cols, rows }) => sendResize(cols, rows));
    const selection = terminal.onSelectionChange(() => {
      if (!currentPreferences.current.terminal.copyOnSelect) return;
      const value = terminal.getSelection();
      if (value) void writeText(value).catch(() => undefined);
    });
    const bell = terminal.onBell(() => {
      if (!currentPreferences.current.terminal.bell) return;
      playBell();
    });
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(element);

    function terminalEvents() {
      const events = new Channel<TerminalEvent>();
      events.onmessage = (event) => {
        if (!mounted) return;
        if (event.type === "output") terminal.write(Uint8Array.from(event.bytes));
        else if (event.type === "warning") notify(event.message);
        else {
          ended = true;
          setScriptPicker(undefined);
          onStatus(pane.id, false);
          if (event.normal && !pane.local && !pane.container) {
            onExit(pane.id);
            return;
          }
          setInterrupted(true);
          setClosed(true);
          setPrediction(undefined);
          terminal.write("\r\n\x1b[90m[会话已结束]\x1b[0m\r\n");
          void request(closeCommand, { id: pane.id });
        }
      };
      return events;
    }

    async function enterCredential(host: Connection, reason: string | null) {
      const auth = await askCredential(host, reason, pane.id);
      if (auth && mounted) {
        Object.assign(host, auth);
        return true;
      }
      if (mounted) { setStatus("连接已取消"); setClosed(true); onStatus(pane.id, false); }
      return false;
    }
    async function open() {
      const args = {
        id: pane.id, cols: terminal.cols, rows: terminal.rows,
        enhanced: options.terminal.enhanced,
        logDirectory: options.terminal.logEnabled ? options.terminal.logDirectory : null,
        plainLogs: options.terminal.plainLogs,
      };
      try {
        if (pane.local) {
          await request("open_local_terminal", { id: pane.id, cols: terminal.cols, rows: terminal.rows, events: terminalEvents() });
        } else if (pane.host) {
          const host: Connection & { settings: Preferences["ssh"] } = { ...pane.host, settings: options.ssh };
          let response: OpenResult | undefined;
          while (mounted) {
            response = await request<OpenResult>("open_ssh", { ...args, host, events: terminalEvents() });
            if (response.type === "connected") {
              if (mounted) {
                saveTrust(pane.host, host.fingerprint);
                if (response.credentialWarning) notify(response.credentialWarning);
              }
              break;
            }
            if (!mounted) return;
            if (response.type === "unverified") {
              if (!await trust(host, response.fingerprint, pane.id, response.changed)) {
                if (mounted) { setStatus("连接已取消"); setClosed(true); onStatus(pane.id, false); }
                return;
              }
              if (response.changed) host.previousFingerprint = host.fingerprint;
              host.fingerprint = response.fingerprint;
              if (!host.secret && !host.keyFile && !host.agent) {
                const saved = await request<boolean>("has_ssh_credential", {
                  profile: host.id,
                  identity: { hostname: host.hostname.trim(), username: host.username.trim(), port: host.port,
                    fingerprint: host.previousFingerprint ?? host.fingerprint },
                }).catch(() => false);
                if (!mounted || (!saved && !await enterCredential(host, null))) return;
              }
            } else if (!await enterCredential(host, response.reason)) return;
          }
          if (!mounted && response?.type !== "connected") return;
        } else {
          await request("split_ssh", { ...args, source: pane.source, container: pane.container ?? null, events: terminalEvents() });
        }
        opened = true;
        if (!mounted) {
          void request(closeCommand, { id: pane.id });
          return;
        }
        sendResize(terminal.cols, terminal.rows);
        setStatus("");
        if (!ended) { onReconnected(); onStatus(pane.id, true); }
        if (sshTerminal && !inputOrigin) notify("当前终端组件不支持实时广播");
        if (focusOnOpen.current && element?.offsetWidth) terminal.focus();
      } catch (error) {
        if (mounted) { setStatus(message(error)); setClosed(true); setInterrupted(retry > 0); onStatus(pane.id, false); }
      } finally {
        if (pane.host) delete pane.host.secret;
      }
    }
    void open();
    return () => {
      mounted = false;
      for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.removeEventListener(event, updateSuggestions);
      observer.disconnect();
      resize.dispose();
      refit.current = undefined;
      clearTimeout(resizeTimer);
      element.removeEventListener("paste", clipboardPaste, true);
      pasteInput.current = undefined;
      stdin.dispose();
      inputOrigin?.dispose();
      unregisterReceiver?.();
      cwd.dispose();
      prompt.dispose();
      keepClear.dispose();
      predictionLayout.dispose();
      cursorLayout.dispose();
      selection.dispose();
      bell.dispose();
      webglAddon.current = undefined;
      terminal.dispose();
      term.current = null;
      finder.current = null;
      if (opened) void request(closeCommand, { id: pane.id });
    };
  }, [pane, onPath, onStatus, onExit, trust, saveTrust, askCredential, notify, registerBroadcastReceiver, forwardTerminalInput]);

  useEffect(() => {
    const terminal = term.current;
    if (!terminal || !fontsReady) return;
    terminal.options.fontFamily = terminalFonts[currentPreferences.current.terminalFont];
    if (!preferences.terminal.webgl) {
      webglAddon.current?.dispose();
      webglAddon.current = undefined;
    } else if (!webglAddon.current) {
      const addon = new WebglAddon();
      addon.onContextLoss(() => { addon.dispose(); webglAddon.current = undefined; });
      try {
        terminal.loadAddon(addon);
        webglAddon.current = addon;
      } catch { addon.dispose(); }
    }
    refit.current?.();
  }, [pane, fontsReady, preferences.terminal.webgl]);

  const retryDelay = [3, 6, 12, 20, 30][retry];
  const retrying = interrupted && preferences.terminal.autoReconnect && Boolean(reconnect) && !cancelledRetry && retryDelay !== undefined;
  useEffect(() => {
    if (!retrying) return;
    const deadline = Date.now() + retryDelay * 1000;
    const tick = () => setRetryIn(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const countdown = setInterval(tick, 250);
    const timer = setTimeout(() => retryAction.current?.(true), retryDelay * 1000);
    return () => { clearInterval(countdown); clearTimeout(timer); };
  }, [retrying, retryDelay]);

  function mouseAction(action: Preferences["terminal"]["rightClick"]) {
    if (action === "copy") {
      const value = term.current?.getSelection();
      if (value) void writeText(value).catch((error) => notify(message(error)));
    } else if (action === "paste" && !closed) {
      pasteClipboard();
    }
  }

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
      <div ref={holder} className="terminal-canvas" aria-label="终端"
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          if (preferences.terminal.middleClick === "menu") setContext({ x: event.clientX, y: event.clientY });
          else mouseAction(preferences.terminal.middleClick);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (preferences.terminal.rightClick === "menu") setContext({ x: event.clientX, y: event.clientY });
          else mouseAction(preferences.terminal.rightClick);
        }} />
      {prediction && <code className="terminal-prediction" title="按 Tab 或右方向键接受" aria-hidden="true"
        style={{ left: prediction.left, top: prediction.top, fontSize: preferences.size, fontFamily: terminalFonts[preferences.terminalFont], height: prediction.rowHeight, maxWidth: prediction.maxWidth, lineHeight: prediction.rowHeight + "px" }}>{prediction.text}</code>}
      <ActionMenu label="终端操作" contextOnly context={context} restoreFocus={() => term.current?.focus()} items={[
        { label: "复制", disabled: !term.current?.hasSelection(), action: () => {
          const selection = term.current?.getSelection();
          if (selection) void writeText(selection).catch((error) => notify(message(error)));
        } },
        { label: "粘贴", disabled: closed, action: () => {
          pasteClipboard();
        } },
        { label: "全选", action: () => term.current?.selectAll() },
        { label: "查找", action: () => { setFind(true); findInput.current?.focus(); } },
        { label: "清屏", action: () => term.current?.clear() },
      ]} />
      {scriptPicker && <div className="terminal-script-picker">
        <div className="terminal-script-query"><span aria-hidden="true">@</span>
          <input ref={scriptSearch} role="combobox" aria-label="查找本机脚本" aria-expanded="true"
            aria-controls={scriptListId} aria-activedescendant={scriptMatches.length ? scriptListId + "-" + scriptPicker.index : undefined}
            autoComplete="off" spellCheck={false} value={scriptPicker.query}
            onBlur={() => { composingScriptQuery.current = false; setScriptPicker(undefined); }}
            onCompositionStart={() => { composingScriptQuery.current = true; }}
            onCompositionEnd={(event) => { composingScriptQuery.current = false; updateScriptQuery(event.currentTarget.value); }}
            onChange={(event) => updateScriptQuery(event.target.value)} onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || composingScriptQuery.current) return;
              if (event.key === "Escape" || event.key === "Enter") {
                event.preventDefault();
                closeScriptPicker(event.key === "Enter" ? scriptMatches[scriptPicker.index]?.id : undefined);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setScriptPicker({ ...scriptPicker, index: (scriptPicker.index + step + scriptMatches.length) % scriptMatches.length });
              }
            }} />
        </div>
        <div role="listbox" aria-label="本机脚本" id={scriptListId} className="terminal-script-options">
          {scriptMatches.map((item, index) => {
            const start = item.name.toLocaleLowerCase().indexOf(scriptPicker.query.toLocaleLowerCase());
            const end = start + scriptPicker.query.length;
            return <button key={item.id} type="button" role="option" tabIndex={-1} id={scriptListId + "-" + index}
              aria-selected={index === scriptPicker.index} onMouseDown={(event) => event.preventDefault()}
              onClick={() => closeScriptPicker(item.id)}><FileCode2 size={14} /><span>
                {scriptPicker.query ? <>{item.name.slice(0, start)}<mark>{item.name.slice(start, end)}</mark>{item.name.slice(end)}</> : item.name}
              </span></button>;
          })}
        </div>
      </div>}
      {find && <form className="terminal-find" onSubmit={(event) => { event.preventDefault(); search(query); }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); hideSearch(); } }}>
        <input ref={findInput} aria-label="查找终端内容" placeholder="查找终端内容" value={query}
          onChange={(event) => { setQuery(event.target.value); search(event.target.value); }} />
        <span className={matched === false ? "no-match" : ""} role="status">
          {matched === undefined ? "" : matched ? "已匹配" : "无匹配"}
        </span>
        <button type="button" className="icon" aria-label="查找上一处" disabled={!matched} onClick={() => search(query, true)}>↑</button>
        <button className="icon" aria-label="查找下一处" disabled={!matched}>↓</button>
        <button type="button" className="icon" aria-label="关闭查找" onClick={hideSearch}>×</button>
      </form>}
      {(status || (closed && reconnect)) && <div className="terminal-status" role="status">
        {status.startsWith("正在") ? <LoaderCircle className="spin" size={17} /> : <TerminalSquare size={17} />}
        <span>{retrying ? "将在 " + retryIn + " 秒后进行第 " + (retry + 1) + "/5 次重连" : status || "SSH 会话已断开"}</span>
        {retrying && <button type="button" className="pill" onClick={() => setCancelledRetry(true)}>取消重试</button>}
        {closed && reconnect && <button className="pill primary" onClick={() => reconnect()}>重新连接</button>}
      </div>}
    </div>
  );
}
