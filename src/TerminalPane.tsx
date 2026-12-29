import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { quoteCommandArgument } from "./commandParameters";
import { runnableShortcuts, shortcutSuggestions } from "./shortcuts";
import { loadHostHistory, nextSuggestionWord, pickTerminalSuggestion, recordHostCommand, saveHostHistory } from "./terminalSuggest";
import { buffers, ScrollbackSearch } from "./ScrollbackSearch";
import type { Terminal } from "@xterm/xterm";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FileCode2, LoaderCircle, TerminalSquare } from "lucide-react";
import { hasDesktop, message, request, isWindows } from "./data";
import type { Auth, Connection, Host, OpenResult, Pane } from "./data";
import { ActionMenu, Modal, SelectField } from "./ui";
import { normalizeScript } from "./scriptType";
import { createPasteEcho } from "./terminalPasteEcho";
import type { ScriptType } from "./scriptType";
import { isMac, terminalBaseColor, terminalBoldWeight, terminalFonts, terminalFontWeight, terminalLineHeight, terminalTheme } from "./preferences";
import type { Preferences } from "./preferences";
import { createXtermEngine, enableXtermGpu, onXtermUserInput } from "./terminalEngine";
import type { TerminalSearch } from "./terminalEngine";

const TerminalEditor = lazy(() => import("./TerminalEditor").then(({ TerminalEditor }) => ({ default: TerminalEditor })));

export type TerminalTool = {
  action: "search" | "clear" | "paste" | "focus" | "edit";
  sequence: string;
  text?: string;
  execute?: boolean;
  language?: ScriptType;
};

import { commonCommands, playBell, repeatableCommands, sshStartupStages, terminalRenderTheme } from "./terminalPaneHelpers";
const recentCommands = new Map<string, string[]>();

export type BroadcastInput = { kind: "keys" | "paste"; text: string };

type ScriptPicker = { query: string; items: ReturnType<typeof runnableShortcuts>; index: number };
type ScriptPickerPosition = { left: number; anchorY: number; above: boolean; maxHeight: number };


type CursorOverlay = { text: string; left: number; top: number; rowHeight: number; maxWidth: number };

type Props = {
  pane: Pane;
  connectionName: string;
  visible: boolean;
  autoFocus: boolean;
  preferences: Preferences;
  dark: boolean;
  zoom: (delta: number) => void;
  onPath: (id: string, path: string) => void;
  onStatus: (id: string, connected: boolean) => void;
  onExit: (id: string) => void;
  onScriptPick: (id: string, paneId: string) => void;
  trust: (host: Host, fingerprint: string, paneId: string, changed?: boolean) => Promise<boolean>;
  saveTrust: (host: Host, fingerprint?: string, paneId?: string) => void;
  askCredential: (host: Host, reason: string | null, paneId: string) => Promise<Auth | undefined>;
  onFocus: (id: string) => void;
  notify: (text: string) => void;
  retry: number;
  onReconnected: () => void;
  reconnect?: (automatic?: boolean) => void;
  jumpHosts?: { id: string; label: string; group: string }[];
  reconnectViaJump?: (jumpHostId: string) => void;
  registerBroadcastReceiver: (id: string, receive: (input: BroadcastInput) => void) => () => void;
  forwardTerminalInput: (source: string, input: BroadcastInput) => boolean;
  tool?: TerminalTool;
};

export function TerminalPane({ pane, connectionName, visible, autoFocus, preferences, dark, zoom, onPath, onStatus, onExit, trust, saveTrust, askCredential, onFocus, notify, reconnect, jumpHosts, reconnectViaJump, retry, onReconnected, tool, registerBroadcastReceiver, forwardTerminalInput, onScriptPick }: Props) {
  const [globalSearch, setGlobalSearch] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef(autoFocus);
  focusOnOpen.current = autoFocus;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const term = useRef<Terminal | null>(null);
  const pasteInput = useRef<(text: string, broadcast: boolean, execute?: boolean) => void>(undefined);
  const [editor, setEditor] = useState<{ text: string; language?: ScriptType }>();
  const fillFromEditor = useRef<(text: string, mysql: boolean, signal: AbortSignal) => Promise<void>>(undefined);

  function closeEditor() {
    setEditor(undefined);
    requestAnimationFrame(() => term.current?.focus());
  }

  function pasteClipboard() {
    const paste = pasteInput.current;
    void readText().then((value) => { if (paste === pasteInput.current) paste?.(value, true); })
      .catch((error) => notify(message(error)));
  }
  const refit = useRef<() => void>(undefined);
  const currentPreferences = useRef(preferences);
  currentPreferences.current = preferences;
  const finder = useRef<TerminalSearch | null>(null);
  const scriptListId = useId();
  const scriptSelection = useRef<(id: string) => void>(undefined);
  const currentScriptPicker = useRef<ScriptPicker | undefined>(undefined);
  const onScriptPickRef = useRef(onScriptPick);
  onScriptPickRef.current = onScriptPick;
  const [scriptPicker, setScriptPicker] = useState<ScriptPicker>();
  const [scriptPosition, setScriptPosition] = useState<ScriptPickerPosition>();
  function updateScriptPicker(next?: ScriptPicker) {
    currentScriptPicker.current = next;
    setScriptPicker(next);
    if (!next) setScriptPosition(undefined);
  }
  useEffect(() => { if (!autoFocus) updateScriptPicker(); }, [autoFocus]);
  const pickerVisible = Boolean(scriptPosition);
  useEffect(() => {
    const input = term.current?.textarea;
    if (!scriptPicker || !pickerVisible || !input) return;
    const optionId = scriptListId + "-" + scriptPicker.index;
    document.getElementById(optionId)?.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-controls", scriptListId);
    input.setAttribute("aria-activedescendant", optionId);
    return () => {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-activedescendant");
    };
  }, [scriptListId, scriptPicker, pickerVisible]);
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
  const [prediction, setPrediction] = useState<CursorOverlay>();
  const [localEcho, setLocalEcho] = useState<CursorOverlay>();
  const [fontsReady, setFontsReady] = useState(false);
  const fontFamily = terminalFonts[preferences.terminalFont].family;
  const fontWeight = terminalFontWeight(preferences.terminalPalette);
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
    } else if (tool?.action === "edit") {
      setEditor({ text: tool.text ?? "", language: tool.language });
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
  const [status, setStatus] = useState(pane.local ? "正在启动本地终端…" : "正在准备 SSH 终端…");
  const [shellReady, setShellReady] = useState(false);
  const [waitingForOutput, setWaitingForOutput] = useState(false);
  const hasSshConnectCard = hasDesktop && !pane.local && !pane.container;
  const connecting = hasSshConnectCard && !shellReady && !closed;
  const leaving = hasSshConnectCard && shellReady && !status && !closed;
  useEffect(() => {
    const transparency = matchMedia("(prefers-reduced-transparency: reduce)");
    const applyTheme = () => {
      if (term.current) term.current.options.theme = terminalRenderTheme(preferences.terminalPalette, transparency.matches);
    };
    applyTheme();
    transparency.addEventListener("change", applyTheme);
    return () => transparency.removeEventListener("change", applyTheme);
  }, [preferences.terminalPalette]);
  useEffect(() => {
    const terminal = term.current;
    if (!terminal) return;
    terminal.options.cursorStyle = preferences.terminal.cursorStyle;
    terminal.options.cursorBlink = preferences.terminal.cursorBlink;
    terminal.options.scrollback = preferences.terminal.scrollback;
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
    let startupStarted = performance.now();
    let startupPhaseStarted = startupStarted;
    let startupPhase: string | undefined;
    let receivedOutput = false;
    let receivedPrompt = false;
    let outputHintTimer: ReturnType<typeof setTimeout> | undefined;
    const timingPrefix = "kavro.ssh." + pane.id + ".";
    const timingNames = new Set<string>();

    function recordStartup(name: string, start: number, end = performance.now()) {
      if (pane.local) return;
      const label = timingPrefix + name;
      performance.clearMeasures(label);
      performance.measure(label, { start, end });
      timingNames.add(label);
    }

    function changeStartupPhase(phase?: string, now = performance.now()) {
      if (startupPhase) recordStartup(startupPhase, startupPhaseStarted, now);
      startupPhase = phase;
      startupPhaseStarted = now;
    }
    let opened = false;
    let ended = false;
    let fitFrame = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const options = currentPreferences.current;
    const requestedFont = terminalFonts[options.terminalFont].family;
    const weight = terminalFontWeight(options.terminalPalette);
    const { terminal, fit, search } = createXtermEngine({
      allowProposedApi: true,
      allowTransparency: true,
      minimumContrastRatio: 4.5,
      cursorBlink: options.terminal.cursorBlink,
      rightClickSelectsWord: false,
      cursorStyle: options.terminal.cursorStyle,
      fontFamily: document.fonts.check(weight + " " + options.size + "px " + requestedFont, "W中文\ue0b0")
        ? requestedFont : "ui-monospace, monospace",
      fontSize: options.size,
      fontWeight: weight,
      fontWeightBold: terminalBoldWeight,
      letterSpacing: 0,
      lineHeight: terminalLineHeight,
      scrollback: options.terminal.scrollback,
      theme: terminalRenderTheme(options.terminalPalette, matchMedia("(prefers-reduced-transparency: reduce)").matches),
    }, (uri) => void openUrl(uri).catch((error) => notify(message(error))));
    const pasteEcho = createPasteEcho((bytes) => { if (mounted) terminal.write(bytes); });
    term.current = terminal;
    buffers.set(pane.id, { terminal, name: connectionName });
    finder.current = search;
    let command: string | undefined;
    let suggestion = "";
    let recovering = false;
    let predictionVisible = false;
    let echoVisible = false;
    let echoAllowed = false;
    let echoTimer: ReturnType<typeof setTimeout>;
    const history: string[] = [];
    const historyKey = pane.host?.id;
    let hostHistory = loadHostHistory(historyKey);
    let currentCwd: string | undefined;
    let favorites = shortcutSuggestions();
    const updateSuggestions = () => { favorites = shortcutSuggestions(); };
    for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.addEventListener(event, updateSuggestions);
    let inputCell: { x: number; y: number } | undefined;
    let overlayFrame = 0;
    let overlayTimer: ReturnType<typeof setTimeout> | undefined;
    let outputWindowStart = -Infinity;
    let outputWindowBytes = 0;
    let heavyOutputUntil = 0;
    let predictionDirty = false;
    let recoveryReady = false;
    function noteOutput(bytes: number) {
      const now = performance.now();
      if (now - outputWindowStart >= 16) {
        outputWindowStart = now;
        outputWindowBytes = 0;
      }
      outputWindowBytes += bytes;
      if (outputWindowBytes > 4096) heavyOutputUntil = now + 75;
    }
    function scheduleOverlays() {
      if (!visibleRef.current || overlayFrame || overlayTimer !== undefined) return;
      if (!predictionDirty && !suggestion && !predictionVisible && !recovering && !echoVisible
        && !currentScriptPicker.current && !(echoAllowed && command && currentPreferences.current.terminal.localEcho)) return;
      overlayFrame = requestAnimationFrame(() => {
        overlayFrame = 0;
        const idleIn = heavyOutputUntil - performance.now();
        if (idleIn > 0) {
          predictionVisible = false;
          setPrediction(undefined);
          hideLocalEcho();
          overlayTimer = setTimeout(() => {
            overlayTimer = undefined;
            scheduleOverlays();
          }, idleIn);
          return;
        }
        positionOverlays();
      });
    }
    const cursorLayout = terminal.onScroll(scheduleOverlays);
    function cursorPosition() {
      const buffer = terminal.buffer.active;
      if (!terminal.cols || !terminal.rows || buffer.type !== "normal" || buffer.viewportY !== buffer.baseY) return;
      const screen = terminal.element?.querySelector<HTMLElement>(".xterm-screen");
      const frame = element?.parentElement?.getBoundingClientRect();
      const bounds = screen?.getBoundingClientRect();
      if (!frame || !bounds?.width || !bounds.height) return;
      const rowHeight = bounds.height / terminal.rows;
      const columnWidth = bounds.width / terminal.cols;
      return {
        left: bounds.left - frame.left + buffer.cursorX * columnWidth,
        top: bounds.top - frame.top + buffer.cursorY * rowHeight,
        rowHeight, columnWidth, frame,
      };
    }
    function positionScripts(cursor: ReturnType<typeof cursorPosition>) {
      const picker = currentScriptPicker.current;
      if (!picker) return;
      if (!cursor) { updateScriptPicker(); return; }
      const { frame, top, rowHeight } = cursor;
      const gap = 6;
      const below = top + rowHeight + gap;
      const above = top - gap;
      const roomBelow = frame.height - below - gap;
      const roomAbove = above - gap;
      const needs = Math.min(220, picker.items.length * 30 + 10);
      const placeBelow = roomBelow >= needs || roomBelow >= roomAbove;
      const maxHeight = Math.min(220, placeBelow ? roomBelow : roomAbove);
      if (maxHeight < 24) { updateScriptPicker(); return; }
      const width = Math.min(310, frame.width - 2 * gap);
      const left = Math.max(gap, Math.min(cursor.left, frame.width - width - gap));
      setScriptPosition({ left, anchorY: placeBelow ? below : above, above: !placeBelow, maxHeight });
    }
    function hideLocalEcho() {
      if (echoVisible) setLocalEcho(undefined);
      echoVisible = false;
    }
    function stopLocalEcho() {
      echoAllowed = false;
      clearTimeout(echoTimer);
      hideLocalEcho();
    }
    function positionLocalEcho(cursor: ReturnType<typeof cursorPosition>) {
      if (!currentPreferences.current.terminal.localEcho || !echoAllowed || !inputCell || !command) {
        hideLocalEcho();
        return;
      }
      const buffer = terminal.buffer.active;
      if (buffer.type !== "normal") { stopLocalEcho(); return; }
      const row = buffer.baseY + buffer.cursorY;
      if (row !== inputCell.y || buffer.cursorX < inputCell.x || inputCell.x + command.length >= terminal.cols) {
        stopLocalEcho();
        return;
      }
      const line = buffer.getLine(row);
      const confirmed = line?.translateToString(false, inputCell.x, buffer.cursorX);
      if (confirmed === undefined || !command.startsWith(confirmed)) { stopLocalEcho(); return; }
      const pending = command.slice(confirmed.length);
      if (!cursor || !pending || line?.translateToString(true, buffer.cursorX).trim()) {
        hideLocalEcho();
        return;
      }
      echoVisible = true;
      setLocalEcho({
        text: pending,
        left: cursor.left,
        top: cursor.top,
        rowHeight: cursor.rowHeight,
        maxWidth: cursor.columnWidth * (terminal.cols - buffer.cursorX),
      });
    }
    function positionOverlays() {
      recoverEchoedCommand();
      if (predictionDirty) updateSuggestion();
      const cursor = suggestion || currentScriptPicker.current || (echoAllowed && command && currentPreferences.current.terminal.localEcho)
        ? cursorPosition() : undefined;
      positionPrediction(cursor);
      positionLocalEcho(cursor);
      positionScripts(cursor);
    }
    function positionPrediction(cursor: ReturnType<typeof cursorPosition>) {
      predictionVisible = false;
      if (!currentPreferences.current.suggest || !suggestion) {
        setPrediction(undefined);
        return;
      }
      if (!cursor) {
        setPrediction(undefined);
        return;
      }
      const buffer = terminal.buffer.active;
      const cursorX = buffer.cursorX;
      const cursorRow = buffer.baseY + buffer.cursorY;
      if (!inputCell || command === undefined || cursorRow !== inputCell.y || cursorX !== inputCell.x + command.length
        || buffer.getLine(cursorRow)?.translateToString(false, inputCell.x, cursorX) !== command) {
        setPrediction(undefined);
        return;
      }
      if (cursorX >= terminal.cols - 1) {
        setPrediction(undefined);
        return;
      }
      predictionVisible = true;
      setPrediction({
        text: suggestion.slice(0, terminal.cols - cursorX),
        left: cursor.left,
        top: cursor.top,
        rowHeight: cursor.rowHeight,
        maxWidth: cursor.columnWidth * (terminal.cols - cursorX),
      });
    }
    const predictionLayout = terminal.onWriteParsed(() => {
      if (recovering) recoveryReady = true;
      scheduleOverlays();
    });
    function recoverEchoedCommand() {
      if (!recoveryReady || !recovering || !inputCell) return;
      recoveryReady = false;
      const buffer = terminal.buffer.active;
      const row = buffer.cursorY + buffer.baseY;
      if (row !== inputCell.y || buffer.cursorX < inputCell.x || buffer.type !== "normal") {
        recovering = false;
        return;
      }
      const line = buffer.getLine(row);
      if (line?.translateToString(true, buffer.cursorX).trim()) return;
      const echoed = line?.translateToString(false, inputCell.x, buffer.cursorX);
      if (echoed !== undefined && /^[ -~]{0,512}$/.test(echoed)) {
        command = echoed;
        recovering = false;
        predictionDirty = true;
      }
    }
    function updateSuggestion() {
      predictionDirty = false;
      const prefix = command;
      const settings = currentPreferences.current;
      if (!settings.suggest || !prefix) { suggestion = ""; return; }
      const recent = historyKey && settings.terminal.history ? recentCommands.get(historyKey) : undefined;
      suggestion = pickTerminalSuggestion({
        prefix,
        cwd: currentCwd,
        sessionHistory: history,
        hostHistory: settings.terminal.history ? hostHistory : [],
        recent,
        favorites,
        common: commonCommands,
      });
    }
    function refreshPrediction() {
      predictionVisible = false;
      predictionDirty = true;
      scheduleOverlays();
    }
    const keepClear = terminal.parser.registerCsiHandler({ final: "J" }, (params) =>
      currentPreferences.current.terminal.preserveClear && params[0] === 3);
    const prompt = terminal.parser.registerOscHandler(133, (data) => {
      if (data !== "kavro-prompt") return false;
      if (!receivedPrompt) {
        receivedPrompt = true;
        recordStartup("firstPrompt", startupStarted);
      }
      if (currentScriptPicker.current) updateScriptPicker();
      command = "";
      recovering = false;
      const buffer = terminal.buffer.active;
      inputCell = { x: buffer.cursorX, y: buffer.cursorY + buffer.baseY };
      stopLocalEcho();
      echoAllowed = !pane.local && !pane.container && buffer.type === "normal";
      refreshPrediction();
      return true;
    });
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.isComposing || event.key === "Process") stopLocalEcho();
      const picker = currentScriptPicker.current;
      if (picker && event.type === "keydown" && !event.isComposing
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (event.key === "Escape") {
          event.preventDefault();
          updateScriptPicker();
          return false;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          scriptSelection.current?.(picker.items[picker.index].id);
          return false;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          updateScriptPicker({ ...picker, index: (picker.index + step + picker.items.length) % picker.items.length });
          return false;
        }
      }
      if (event.type === "keydown" && event.key === "ArrowRight" && !event.shiftKey && !event.ctrlKey && !event.metaKey && currentPreferences.current.suggest && suggestion) {
        event.preventDefault();
        const chunk = event.altKey ? nextSuggestionWord(suggestion) : suggestion;
        if (chunk) terminal.input(chunk, true);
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
    terminal.open(element);
    fit.fit();

    const cwd = terminal.parser.registerOscHandler(7, (data) => {
      try {
        const url = new URL(data);
        if (url.protocol === "file:") {
          let path = decodeURIComponent(url.pathname);
          if (pane.local && isWindows) {
            if (url.hostname && url.hostname !== "localhost") path = "//" + url.hostname + path;
            else if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
            path = path.replaceAll("/", "\\");
          }
          currentCwd = path;
          onPath(pane.id, path);
        }
      } catch {
        return false;
      }
      return true;
    });
    const encoder = new TextEncoder();
    const inputCommand = pane.local ? "local_terminal_input" : "terminal_input";
    const sendInput = (data: string) =>
      request(inputCommand, encoder.encode(data), { headers: { "x-kavro-terminal-id": pane.id } });
    const resizeCommand = pane.local ? "local_terminal_resize" : "terminal_resize";
    const closeCommand = pane.local ? "close_local_terminal" : "close_terminal";
    let transmitting = false;
    let queuedInput = "";
    let inputRevision = 0;
    let parsedOutputRevision = -1;
    let pendingTerminalWrites = 0;
    let queuedEditorInput: { text: string; mysqlRevision?: number; signal: AbortSignal; resolve: () => void; reject: (error: unknown) => void } | undefined;
    async function flushInput() {
      transmitting = true;
      try {
        while (mounted && !ended && (queuedInput || queuedEditorInput)) {
          if (queuedInput) {
            const data = queuedInput;
            queuedInput = "";
            await sendInput(data);
            continue;
          }
          const editorWrite = queuedEditorInput!;
          queuedEditorInput = undefined;
          if (!editorWrite.signal.aborted) {
            try {
              const { text, mysqlRevision } = editorWrite;
              if (mysqlRevision !== undefined) requireMysqlPrompt(mysqlRevision);
              const bracketed = terminal.modes.bracketedPasteMode;
              if (!bracketed && /[\n\t]/.test(text)) {
                throw new Error("当前程序不支持整块粘贴。MySQL 可选择「SQL 脚本」，或先在远端打开 Vi 再填入。");
              }
              if (!bracketed && encoder.encode(text).length > 4095) {
                throw new Error("当前程序不支持整块粘贴，单行文本也超过了终端可安全接收的长度。");
              }
              const data = bracketed ? "\x1b[200~" + text + "\x1b[201~" : text;
              if (bracketed) pasteEcho.expect(text);
              terminal.clearSelection();
              command = undefined;
              refreshPrediction();
              inputRevision++;
              await sendInput(data);
            } catch (error) {
              editorWrite.reject(error);
              continue;
            }
          }
          editorWrite.resolve();
        }
      } catch (error) {
        queuedInput = "";
        queuedEditorInput?.reject(error);
        queuedEditorInput = undefined;
        if (mounted) setStatus(message(error));
      } finally {
        if (queuedEditorInput && (!mounted || ended)) {
          queuedEditorInput.reject(new Error("终端已断开，请重新连接后再填入。"));
          queuedEditorInput = undefined;
        }
        transmitting = false;
      }
    }
    function writeInput(data: string) {
      if (!mounted || !opened || ended) return;
      inputRevision++;
      queuedInput += data;
      if (!transmitting) void flushInput();
    }
    let userInput = false;
    let localInput = false;
    const inputOrigin = onXtermUserInput(terminal, () => { userInput = true; });
    const sshTerminal = !pane.local && !pane.container;
    function applyPaste(text: string, broadcast: boolean, execute?: boolean) {
      if (!text || !mounted || !opened || ended) return;
      dismissScripts();
      localInput = true;
      try {
        if (/[\x00-\x1f\x7f-\x9f]/.test(text)) {
          if (terminal.modes.bracketedPasteMode) pasteEcho.expect(text);
          terminal.paste(text);
        } else {
          terminal.input(text, true);
        }
        if (execute) terminal.input("\r", true);
      } finally {
        localInput = false;
      }
      if (broadcast && inputOrigin && sshTerminal) forwardTerminalInput(pane.id, { kind: "paste", text });
    }
    pasteInput.current = applyPaste;
    function hasMysqlPrompt() {
      const buffer = terminal.buffer.active;
      const line = buffer.getLine(buffer.baseY + buffer.cursorY);
      const before = line?.translateToString(false, 0, buffer.cursorX);
      return buffer.type === "normal" && line && !line.isWrapped && before
        && /^(?:mysql|MariaDB \[[^\]]+\])> $/i.test(before) && !line.translateToString(true, buffer.cursorX);
    }
    function requireMysqlPrompt(revision: number) {
      if (pendingTerminalWrites || revision !== inputRevision || parsedOutputRevision !== revision || !hasMysqlPrompt()) {
        throw new Error("请先进入 MySQL 或 MariaDB，在空白提示符处使用「SQL 脚本」。");
      }
    }
    fillFromEditor.current = async (text, mysql, signal) => {
      function checkSession() {
        if (!mounted || !opened || ended) throw new Error("终端已断开，请重新连接后再填入。");
      }
      checkSession();
      let input = normalizeScript(text).replace(/\n+$/, "");
      if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(input)) {
        throw new Error("文本中有终端控制字符，请移除后再填入。");
      }
      const mysqlRevision = mysql ? inputRevision : undefined;
      if (mysqlRevision !== undefined) {
        if (!sshTerminal) throw new Error("请在 SSH 主机的 mysql> 提示符中使用此方式。");
        requireMysqlPrompt(mysqlRevision);
        const path = await request<string>("stage_shortcut_script", { id: pane.id, name: "statement.sql", text });
        if (signal.aborted) return;
        checkSession();
        if (!/^\/tmp\/kavro-scripts-\d+\/[0-9a-f]{48}-statement\.sql$/.test(path)) {
          throw new Error("无法确认远端 SQL 文件路径。");
        }
        input = "source " + path;
      }
      if (signal.aborted) return;
      if (queuedEditorInput && !queuedEditorInput.signal.aborted) throw new Error("正在填入上一段文本，请稍后重试。");
      queuedEditorInput?.resolve();
      dismissScripts();
      stopLocalEcho();
      await new Promise<void>((resolve, reject) => {
        queuedEditorInput = { text: input, mysqlRevision, signal, resolve, reject };
        if (!transmitting) void flushInput();
      });
    };
    function clipboardPaste(event: ClipboardEvent) {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.stopPropagation();
      applyPaste(event.clipboardData.getData("text/plain"), true);
    }
    element.addEventListener("paste", clipboardPaste, true);
    const unregisterReceiver = sshTerminal && inputOrigin ? registerBroadcastReceiver(pane.id, ({ kind, text }) => {
      if (kind === "paste") applyPaste(text, false);
      else {
        dismissScripts();
        terminal.input(text, false);
      }
    }) : undefined;
    function updateScripts(data: string, fromUser: boolean) {
      const picker = currentScriptPicker.current;
      if (picker) {
        if (!fromUser) { updateScriptPicker(); return; }
        let query: string;
        if (data === "\x7f" && picker.query) {
          query = Array.from(picker.query).slice(0, -1).join("");
        } else if (/^[^\x00-\x1f\x7f-\x9f]+$/.test(data) && picker.query.length + data.length <= 512) {
          query = picker.query + data;
        } else {
          updateScriptPicker();
          return;
        }
        const items = runnableShortcuts().filter((item) => item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
        updateScriptPicker(items.length ? { query, items, index: 0 } : undefined);
        if (items.length) scheduleOverlays();
        return;
      }
      if (!fromUser || data !== "@" || !sshTerminal) return;
      const buffer = terminal.buffer.active;
      if (buffer.type !== "normal" || buffer.viewportY !== buffer.baseY) return;
      const row = buffer.cursorY + buffer.baseY;
      const line = buffer.getLine(row);
      const atMarkedPrompt = command === "" && !recovering && inputCell?.x === buffer.cursorX && inputCell.y === row;
      const atShellPrompt = !inputCell && /[#$%❯>] $/.test(line?.translateToString(false, 0, buffer.cursorX) ?? "")
        && !line?.translateToString(true, buffer.cursorX).trim();
      if (!atMarkedPrompt && !atShellPrompt) return;
      const items = runnableShortcuts();
      if (!items.length) return;
      updateScriptPicker({ query: "", items, index: 0 });
      scheduleOverlays();
    }
    scriptSelection.current = (id) => {
      const picker = currentScriptPicker.current;
      if (!picker?.items.some((item) => item.id === id)) return;
      updateScriptPicker();
      // The picker only opens on a blank shell line. Erase the invocation, never on dismissal.
      writeInput("\x7f".repeat(Array.from(picker.query).length + 1));
      if (command !== undefined) command = "";
      refreshPrediction();
      terminal.focus();
      onScriptPickRef.current(id, pane.id);
    };
    function dismissScripts() { if (currentScriptPicker.current) updateScriptPicker(); }
    terminal.textarea?.addEventListener("blur", dismissScripts);
    terminal.textarea?.addEventListener("blur", hideLocalEcho);
    terminal.textarea?.addEventListener("compositionstart", stopLocalEcho);
    const stdin = terminal.onData((data) => {
      const fromUser = userInput && !localInput;
      userInput = false;
      if (!opened || ended) return;
      const forwarded = fromUser && unregisterReceiver && !/^\x1b\[(?:M|<\d+;\d+;\d+[Mm])/.test(data)
        && forwardTerminalInput(pane.id, { kind: "keys", text: data });
      // Protocol replies never change or dismiss the query.
      if (fromUser) updateScripts(data, !forwarded);
      if (command !== undefined) {
        if (currentPreferences.current.terminal.history && data === "\r" && command.trim() && !/(password|secret|token|passphrase)/i.test(command)) {
          history.unshift(command);
          if (history.length > 100) history.pop();
          hostHistory = recordHostCommand(hostHistory, command, currentCwd);
          saveHostHistory(historyKey, hostHistory);
          if (historyKey && repeatableCommands.test(command)) {
            const previous = recentCommands.get(historyKey) ?? [];
            recentCommands.set(historyKey, [command, ...previous.filter((entry) => entry !== command)].slice(0, 30));
          }
        }
        if (data === "\x7f") command = command.slice(0, -1);
        else if (/^[ -~]+$/.test(data) && command.length + data.length <= 512) command += data;
        else {
          recovering = data === "\t" || /^\x1b(?:\[|O)[A-DFH]$/.test(data);
          recoveryReady = false;
          command = undefined;
        }
        refreshPrediction();
      }
      if (data === "\r" || data === "\x03") recovering = false;
      if (!fromUser || forwarded || !/^[ -~]$/.test(data)) stopLocalEcho();
      else if (echoAllowed && currentPreferences.current.terminal.localEcho) {
        clearTimeout(echoTimer);
        echoTimer = setTimeout(stopLocalEcho, 1200);
        scheduleOverlays();
      }
      writeInput(data);
    });
    function fitToPanel() {
      if (mounted && visibleRef.current && element?.clientWidth && element.clientHeight) {
        fit.fit();
        scheduleOverlays();
      }
    }
    function scheduleFit() {
      if (!visibleRef.current || fitFrame) return;
      if (element?.closest('.workbench[data-dock-animating="true"]')) return;
      fitFrame = requestAnimationFrame(() => {
        fitFrame = 0;
        if (element?.closest('.workbench[data-dock-animating="true"]')) return;
        fitToPanel();
      });
    }
    refit.current = scheduleFit;
    let resizePending = false;
    let lastResize = -Infinity;
    let nextSize: { cols: number; rows: number } | undefined;
    function sendResize(cols: number, rows: number) {
      nextSize = { cols, rows };
      scheduleResize();
    }
    let finalResize = false;
    function scheduleResize() {
      if (!mounted || !opened || ended || resizePending || resizeTimer !== undefined || !nextSize) return;
      const wait = finalResize ? 0 : Math.max(0, 60 - (performance.now() - lastResize));
      if (wait === 0) void flushResize();
      else resizeTimer = setTimeout(() => { resizeTimer = undefined; void flushResize(); }, wait);
    }
    async function flushResize() {
      if (!mounted || ended || !nextSize) return;
      const size = nextSize;
      nextSize = undefined;
      finalResize = false;
      resizePending = true;
      lastResize = performance.now();
      try {
        await request(resizeCommand, { id: pane.id, ...size });
      } catch { /* The session can close while a resize is in flight. */ }
      finally {
        resizePending = false;
        scheduleResize();
      }
    }
    function commitPanelSize(event: Event) {
      const scope = (event as CustomEvent<Element | null>).detail;
      if (!element || !visibleRef.current || (scope && !scope.contains(element))) return;
      cancelAnimationFrame(fitFrame);
      fitFrame = 0;
      fitToPanel();
      if (!nextSize) return;
      clearTimeout(resizeTimer);
      resizeTimer = undefined;
      finalResize = true;
      scheduleResize();
    }
    window.addEventListener("kavro-resize-end", commitPanelSize);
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

    let activeEventStream = 0;
    function terminalEvents() {
      const stream = ++activeEventStream;
      const events = new Channel<ArrayBuffer>();
      const decoder = new TextDecoder();
      let acknowledged = 0;
      let acknowledgeScheduled = false;
      function acknowledge(bytes: number) {
        if (!mounted || stream !== activeEventStream) return;
        acknowledged += bytes;
        if (acknowledgeScheduled) return;
        acknowledgeScheduled = true;
        queueMicrotask(() => {
          acknowledgeScheduled = false;
          const bytes = acknowledged;
          acknowledged = 0;
          if (mounted && stream === activeEventStream) void request("acknowledge_terminal_output", { id: pane.id, bytes }).catch(() => undefined);
        });
      }
      events.onmessage = (event) => {
        if (!mounted || stream !== activeEventStream) return;
        const frame = new Uint8Array(event);
        const payload = frame.subarray(1);
        if (frame[0] === 0 || frame[0] === 1) {
          if (payload.length && !receivedOutput) {
            receivedOutput = true;
            clearTimeout(outputHintTimer);
            if (outputHintTimer !== undefined) setWaitingForOutput(false);
            recordStartup("firstOutput", startupStarted);
          }
          const output = pasteEcho.filter(payload);
          const revision = inputRevision;
          noteOutput(output.length);
          pendingTerminalWrites++;
          terminal.write(output, () => {
            pendingTerminalWrites--;
            if (output.length && revision === inputRevision) parsedOutputRevision = revision;
            if (frame[0] === 1) acknowledge(payload.length);
          });
        } else if (frame[0] === 3) notify(decoder.decode(payload));
        else if (frame[0] === 4) {
          const stage = sshStartupStages[payload[0]];
          if (stage && !opened && !ended) {
            changeStartupPhase(stage[0]);
            setStatus(stage[1]);
          }
        }
        else if (frame[0] === 2) {
          pasteEcho.clear();
          terminal.write("", () => {
            if (!mounted) return;
            ended = true;
            clearTimeout(outputHintTimer);
            setWaitingForOutput(false);
            stopLocalEcho();
            updateScriptPicker();
            onStatus(pane.id, false);
            if (payload[0] === 1 && !pane.local && !pane.container) {
              onExit(pane.id);
              return;
            }
            setInterrupted(true);
            setClosed(true);
            setPrediction(undefined);
            terminal.write("\r\n\x1b[90m[会话已结束]\x1b[0m\r\n");
            void request(closeCommand, { id: pane.id });
          });
        }
      };
      return events;
    }

    async function enterCredential(host: Connection, reason: string | null) {
      if (mounted) setStatus("等待 SSH 凭据…");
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
        followFileColors: options.terminal.followFileColors,
        compactPrompt: options.terminal.compactPrompt,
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
            startupStarted = performance.now();
            startupPhase = undefined;
            receivedOutput = false;
            receivedPrompt = false;
            setShellReady(false);
            setStatus(host.jump ? `正在经由跳板机 ${host.jump.name} 连接 SSH 主机…` : "正在连接 SSH 主机…");
            response = await request<OpenResult>("open_ssh", {
              ...args, host, freshTransport: pane.freshTransport, events: terminalEvents(),
            });
            if (response.type === "connected") {
              if (mounted) {
                saveTrust(pane.host, host.fingerprint, pane.id);
                if (response.credentialWarning) notify(response.credentialWarning);
              }
              break;
            }
            if (!mounted) return;
            changeStartupPhase();
            if (response.type === "unverified") {
              setStatus("等待确认 SSH 主机身份…");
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
        const ready = performance.now();
        changeStartupPhase(undefined, ready);
        recordStartup("shellReady", startupStarted, ready);
        sendResize(terminal.cols, terminal.rows);
        setStatus("");
        if (!ended) {
          setShellReady(true);
          if (!pane.local && !receivedOutput) {
            outputHintTimer = setTimeout(() => setWaitingForOutput(true), 180);
          }
          onReconnected();
          onStatus(pane.id, true);
        }
        if (sshTerminal && !inputOrigin) notify("当前终端组件不支持实时广播");
        if (focusOnOpen.current && element?.offsetWidth) terminal.focus();
      } catch (error) {
        if (mounted) {
          changeStartupPhase();
          setStatus(message(error)); setClosed(true); setInterrupted(retry > 0); onStatus(pane.id, false);
        }
      } finally {
        if (pane.host) delete pane.host.secret;
      }
    }
    void open();
    return () => {
      mounted = false;
      pasteEcho.clear();
      for (const name of timingNames) performance.clearMeasures(name);
      for (const event of ["storage", "kavro-commands", "kavro-config-restored"]) window.removeEventListener(event, updateSuggestions);
      observer.disconnect();
      window.removeEventListener("kavro-resize-end", commitPanelSize);
      resize.dispose();
      refit.current = undefined;
      cancelAnimationFrame(fitFrame);
      clearTimeout(resizeTimer);
      clearTimeout(outputHintTimer);
      element.removeEventListener("paste", clipboardPaste, true);
      pasteInput.current = undefined;
      fillFromEditor.current = undefined;
      stdin.dispose();
      terminal.textarea?.removeEventListener("blur", dismissScripts);
      terminal.textarea?.removeEventListener("blur", hideLocalEcho);
      terminal.textarea?.removeEventListener("compositionstart", stopLocalEcho);
      stopLocalEcho();
      dismissScripts();
      scriptSelection.current = undefined;
      inputOrigin?.dispose();
      unregisterReceiver?.();
      cwd.dispose();
      prompt.dispose();
      keepClear.dispose();
      predictionLayout.dispose();
      cursorLayout.dispose();
      cancelAnimationFrame(overlayFrame);
      clearTimeout(overlayTimer);
      selection.dispose();
      bell.dispose();
      terminal.dispose();
      if (buffers.get(pane.id)?.terminal === terminal) buffers.delete(pane.id);
      term.current = null;
      finder.current = null;
      if (opened) void request(closeCommand, { id: pane.id });
    };
  }, [pane, onPath, onStatus, onExit, trust, saveTrust, askCredential, notify, registerBroadcastReceiver, forwardTerminalInput]);

  useEffect(() => {
    if (visible) refit.current?.();
  }, [visible]);

  useEffect(() => {
    const terminal = term.current;
    if (!terminal) return;
    const size = preferences.size;
    terminal.options.fontSize = size;
    terminal.options.fontWeight = fontWeight;
    refit.current?.();

    let current = true;
    const apply = () => {
      if (!current || term.current !== terminal) return;
      terminal.options.fontFamily = fontFamily;
      terminal.clearTextureAtlas();
      terminal.refresh(0, terminal.rows - 1);
      refit.current?.();
      setFontsReady(true);
    };
    void Promise.allSettled([fontWeight, terminalBoldWeight].map((weight) =>
      document.fonts.load(weight + " " + size + "px " + fontFamily, "W中文\ue0b0")
    )).then(apply);
    return () => { current = false; };
  }, [pane, fontFamily, fontWeight, preferences.size]);

  useEffect(() => {
    const terminal = term.current;
    if (!terminal || !fontsReady || !preferences.terminal.gpuAcceleration) return;
    return enableXtermGpu(terminal, () => term.current === terminal, () => refit.current?.());
  }, [pane, fontsReady, preferences.terminal.gpuAcceleration]);

  const retryDelay = [3, 6, 12, 20, 30][retry];
  const retrying = !editor && interrupted && preferences.terminal.autoReconnect && Boolean(reconnect) && !cancelledRetry && retryDelay !== undefined;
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
      {preferences.terminal.localEcho && localEcho && <code className="terminal-prediction terminal-local-echo" aria-hidden="true"
        style={{ transform: "translate3d(" + localEcho.left + "px, " + localEcho.top + "px, 0)", fontSize: preferences.size, fontFamily, fontWeight,
          height: localEcho.rowHeight, maxWidth: localEcho.maxWidth, lineHeight: localEcho.rowHeight + "px" }}>{localEcho.text}</code>}
      {prediction && <code className="terminal-prediction" title="按右方向键接受，Alt+右方向键逐词接受" aria-hidden="true"
        style={{ transform: "translate3d(" + prediction.left + "px, " + prediction.top + "px, 0)", fontSize: preferences.size, fontFamily, fontWeight, height: prediction.rowHeight, maxWidth: prediction.maxWidth, lineHeight: prediction.rowHeight + "px" }}>{prediction.text}</code>}
      <ActionMenu label="终端操作" contextOnly context={context} restoreFocus={() => term.current?.focus()} items={[
        { label: "搜索全部终端", action: () => setGlobalSearch(true) },
        { label: "打开选中目录", disabled: !term.current?.getSelection().trim().startsWith("/"), action: () => {
          const path = term.current?.getSelection().trim();
          if (path?.startsWith("/") && !/[\r\n\0]/.test(path)) window.dispatchEvent(new CustomEvent("kavro-directory", { detail: { pane: pane.id, path } }));
        } },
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
      {scriptPicker && scriptPosition && <div className="terminal-script-picker" style={{
        maxHeight: scriptPosition.maxHeight,
        transform: "translate3d(" + scriptPosition.left + "px, " + scriptPosition.anchorY + "px, 0)"
          + (scriptPosition.above ? " translateY(-100%)" : ""),
      }}>
        <div role="listbox" aria-label="本机脚本" id={scriptListId} className="terminal-script-options">
          {scriptPicker.items.map((item, index) => {
            const start = item.name.toLocaleLowerCase().indexOf(scriptPicker.query.toLocaleLowerCase());
            const end = start + scriptPicker.query.length;
            return <button key={item.id} type="button" role="option" tabIndex={-1} id={scriptListId + "-" + index}
              aria-selected={index === scriptPicker.index} onMouseDown={(event) => event.preventDefault()}
              onClick={() => scriptSelection.current?.(item.id)}><FileCode2 size={14} /><span>
                {scriptPicker.query ? <>{item.name.slice(0, start)}<mark>{item.name.slice(start, end)}</mark>{item.name.slice(end)}</> : item.name}
              </span></button>;
          })}
        </div>
      </div>}
      {globalSearch && <ScrollbackSearch close={() => setGlobalSearch(false)} select={key => window.dispatchEvent(new CustomEvent("kavro-focus-pane", { detail: key }))} />}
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
      {editor && <Suspense fallback={<Modal title="终端编辑器" dismiss={closeEditor}><div className="dialog-content">正在打开编辑器…</div></Modal>}>
        <TerminalEditor initialText={editor.text} initialType={editor.language} dark={dark}
          canStageMysql={!pane.local && !pane.container} dismiss={closeEditor}
          fill={(text, mysql, signal) => {
            if (!fillFromEditor.current) return Promise.reject(new Error("终端已断开，请重新连接后再填入。"));
            return fillFromEditor.current(text, mysql, signal);
          }} />
      </Suspense>}
      {!status && waitingForOutput && <span className="terminal-startup-hint" role="status">Shell 已启动，等待远端输出…</span>}
      {(connecting || leaving) && <div className="ssh-connect-card" data-leaving={leaving || undefined}
        role={connecting ? "status" : undefined} aria-hidden={leaving || undefined}>
        <span className="ssh-connect-mark" aria-hidden="true"><TerminalSquare size={19} /></span>
        <strong className="ssh-connect-host" title={connectionName}>{connectionName}</strong>
        <span className="ssh-connect-stage">{leaving ? "连接成功" : status}</span>
        <div className="ssh-connect-track" aria-hidden="true" />
      </div>}
      {!connecting && (status || (closed && reconnect)) && <div className="terminal-status" role="status">
        <div className="terminal-status-card">
          <div className="terminal-status-head">
            {status.startsWith("正在") ? <LoaderCircle className="spin" size={18} /> : <TerminalSquare size={18} />}
            <span>{retrying ? "将在 " + retryIn + " 秒后进行第 " + (retry + 1) + "/5 次重连" : status || "SSH 会话已断开"}</span>
          </div>
          {(retrying || (closed && reconnect)) && <div className="terminal-status-actions">
            {retrying && <button type="button" className="pill" onClick={() => setCancelledRetry(true)}>取消重试</button>}
            {closed && reconnect && <button type="button" className="pill primary" onClick={() => {
              setCancelledRetry(true);
              reconnect();
            }}>重新连接</button>}
            {closed && reconnectViaJump && jumpHosts && jumpHosts.length > 0 && (
              <span className="terminal-jump-select" title="仅本次会话临时经由跳板机连接，不修改原主机配置">
                <SelectField
                  label="经由跳板机单次连接"
                  value=""
                  selectedLabel="经由跳板机连接…"
                  fitOptions
                  options={jumpHosts.map((h) => ({
                    value: h.id,
                    label: h.label,
                    group: h.group,
                  }))}
                  change={(chosen) => {
                    if (!chosen) return;
                    setCancelledRetry(true);
                    reconnectViaJump(chosen);
                  }}
                />
              </span>
            )}
          </div>}
        </div>
      </div>}
    </div>
  );
}
