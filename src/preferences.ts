import type { ITheme } from "@xterm/xterm";

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
export const isLinux = typeof navigator !== "undefined" && /Linux/i.test(navigator.platform);
export const preferenceKey = "kavro-preferences";

export const windowPresetGroups = [
  { label: "常用尺寸", sizes: [
    "1024x640", "1024x768", "1280x720", "1280x768", "1280x800", "1280x960", "1280x1024",
    "1360x768", "1366x768", "1440x900", "1440x1080", "1536x864", "1600x900", "1600x1024",
    "1680x1050", "1768x992", "1920x1080", "1920x1200",
  ] },
  { label: "2K / 4K / 高分辨率", sizes: [
    "2048x1080", "2240x1400", "2560x1440", "2560x1600", "2880x1800", "3000x2000",
    "3200x1800", "3840x2160", "3840x2400", "4096x2160", "5120x2880", "6016x3384", "7680x4320",
  ] },
  { label: "超宽屏", sizes: ["2560x1080", "3440x1440", "3840x1600", "5120x1440", "5120x2160", "7680x2160"] },
  { label: "竖屏", sizes: ["1080x1920", "1200x1920", "1440x2560", "1600x2560", "2160x3840"] },
] as const;
export type WindowPreset = "custom" | typeof windowPresetGroups[number]["sizes"][number];
export type WindowMode = "fit" | "remember" | "fixed";
export type WindowSize = { width: number; height: number };
export type WindowBounds = WindowSize & { position?: { x: number; y: number } | null };

export const windowLimits = { minWidth: 820, minHeight: 570, maxWidth: 7680, maxHeight: 4320 };

export function normalizeProxy(value: string) {
  const text = value.trim();
  if (!text) return "";
  const invalid = "请输入 HTTP、HTTPS 或 SOCKS5 代理地址，例如 http://127.0.0.1:7890";
  let url: URL;
  try { url = new URL(text); } catch { throw new Error(invalid); }
  if (!/^(?:https?|socks5h?):\/\//i.test(text) || !url.hostname || url.username || url.password
    || (url.pathname && url.pathname !== "/") || url.search || url.hash) throw new Error(invalid);
  return url.protocol + "//" + url.host;
}

export const appThemes = {
  dark: { name: "深色", swatches: ["#19191b", "#222225", "#8ce4dc"] },
  light: { name: "浅色", swatches: ["#f4f5f6", "#ffffff", "#11675e"] },
} as const;

export const palettes = {
  monokai: {
    name: "Monokai",
    terminal: {
      background: "#19191c", foreground: "#f8f8f2", cursor: "#f8f8f0", selectionBackground: "#49483e",
      black: "#242424", red: "#f92672", green: "#a6e22e", yellow: "#e6db74", blue: "#66d9ef",
      magenta: "#ae81ff", cyan: "#a1efe4", white: "#f8f8f2", brightBlack: "#75715e",
      brightRed: "#ff6188", brightGreen: "#b7ed59", brightYellow: "#fcf394", brightBlue: "#78dce8",
      brightMagenta: "#c0a0ff", brightCyan: "#a1efe4", brightWhite: "#ffffff",
    },
  },
  light: {
    name: "浅色终端",
    terminal: { background: "#f7f8fa", foreground: "#24292f", cursor: "#24292f", selectionBackground: "#b6d2ef",
      black: "#24292f", red: "#b42334", green: "#216e39", yellow: "#725200", blue: "#1756a9",
      magenta: "#7438a2", cyan: "#11686e", white: "#465262", brightBlack: "#57606a", brightRed: "#ab273b",
      brightGreen: "#277741", brightYellow: "#765504", brightBlue: "#185db1", brightMagenta: "#793ca2",
      brightCyan: "#146b73", brightWhite: "#39424e" },
  },
  graphite: {
    name: "深灰",
    terminal: { background: "#19191c", foreground: "#ececec", cursor: "#ececec",
      selectionBackground: "#505050",
      black: "#27272a", red: "#f47c8a", green: "#72c79e", yellow: "#e0c079", blue: "#89aefe",
      magenta: "#c7a2eb", cyan: "#79d1d3", white: "#d4d4d8", brightBlack: "#83838a",
      brightRed: "#ffa0ab", brightGreen: "#9be1bc", brightYellow: "#f5d99b", brightBlue: "#b0c8ff",
      brightMagenta: "#dfbdf8", brightCyan: "#a3e8eb", brightWhite: "#fafafa" },
  },
} satisfies Record<string, { name: string; terminal: ITheme }>;

export const terminalFonts = {
  jetbrains: '"JetBrains Mono Variable", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", monospace',
  fira: '"Fira Code Variable", "Microsoft YaHei UI", "PingFang SC", monospace',
  plex: '"IBM Plex Mono", "Microsoft YaHei UI", "PingFang SC", monospace',
  cascadia: '"Cascadia Mono", Consolas, "Microsoft YaHei UI", monospace',
  system: 'ui-monospace, "SFMono-Regular", Consolas, "Microsoft YaHei UI", monospace',
} as const;
export const shortcuts = [
  { group: "基础", key: "newHost", name: "新建 SSH 连接", default: "Ctrl+Shift+N" },
  { group: "基础", key: "find", name: "查找终端内容", default: "Ctrl+F" },
  { group: "基础", key: "commands", name: "显示快捷指令", default: "Ctrl+Shift+K" },
  { group: "基础", key: "assets", name: "显示或隐藏资产列表", default: "Ctrl+Shift+B" },
  { group: "基础", key: "refresh", name: "刷新文件目录", default: "F5" },
  { group: "窗口", key: "fullscreen", name: "切换全屏", default: "F11" },
  { group: "窗口", key: "home", name: "返回终端工作台", default: "Alt+Home" },
  { group: "窗口", key: "newWindow", name: "在新窗口连接当前主机", default: "Ctrl+Shift+H" },
  { group: "分屏", key: "splitRight", name: "左右分屏", default: "Ctrl+Shift+=" },
  { group: "分屏", key: "splitDown", name: "上下分屏", default: "Ctrl+Shift+-" },
  { group: "分屏", key: "focusLeft", name: "聚焦左侧分屏", default: "Ctrl+Shift+ArrowLeft" },
  { group: "分屏", key: "focusRight", name: "聚焦右侧分屏", default: "Ctrl+Shift+ArrowRight" },
  { group: "分屏", key: "focusUp", name: "聚焦上方分屏", default: "Ctrl+Shift+ArrowUp" },
  { group: "分屏", key: "focusDown", name: "聚焦下方分屏", default: "Ctrl+Shift+ArrowDown" },
  { group: "标签", key: "closeTab", name: "关闭当前标签", default: "Ctrl+W" },
  { group: "标签", key: "newTab", name: "新建当前主机会话", default: "Ctrl+Shift+T" },
  { group: "标签", key: "moveLeft", name: "标签左移", default: "Alt+ArrowLeft" },
  { group: "标签", key: "moveRight", name: "标签右移", default: "Alt+ArrowRight" },
  { group: "标签", key: "closeOthers", name: "关闭其他标签", default: "Alt+O" },
  { group: "标签", key: "closeAll", name: "关闭全部标签", default: "Alt+C" },
  { group: "标签", key: "closeLeft", name: "关闭左侧标签", default: "Alt+L" },
  { group: "标签", key: "closeRight", name: "关闭右侧标签", default: "Alt+R" },
] as const;

export type MouseAction = "none" | "menu" | "copy" | "paste";
export const terminalDefaults = {
  copyOnSelect: true, autoReconnect: false, enhanced: true, history: true, webgl: true,
  bell: false, ctrlV: false, smartCopy: false, plainLogs: true, cursorBlink: true, cursorStyle: "bar" as "bar" | "block" | "underline", scrollback: 5000, preserveClear: false,
  logEnabled: false, logDirectory: "",
  middleClick: (isLinux ? "paste" : "none") as MouseAction, rightClick: "paste" as MouseAction,
};
export const sshDefaults = { username: "root", port: 22, timeout: 15, keepalive: 20, keepaliveFailures: 3 };
export const sftpDefaults = {
  follow: true, hidden: true, layout: "side" as "side" | "stack" | "remote",
  timeout: 60, localPath: "", openFile: "edit" as "edit" | "download",
  localColumns: ["bytes", "modified"] as string[], remoteColumns: ["bytes", "modified"] as string[],
};
export type Shortcut = (typeof shortcuts)[number]["key"];
const macHotkeys: Partial<Record<Shortcut, string>> = {
  newHost: "Shift+Meta+N", find: "Meta+F", commands: "Meta+K", assets: "Meta+B",
  refresh: "Meta+R", fullscreen: "Ctrl+Meta+F", newWindow: "Shift+Meta+H",
  closeTab: "Meta+W", newTab: "Meta+T", splitRight: "Meta+D", splitDown: "Shift+Meta+D",
};
export function defaultHotkey(key: Shortcut, legacy: string, mac = isMac) {
  const macDefault = mac && macHotkeys[key];
  if (macDefault) return macDefault;
  if (key === "find") return "Ctrl+Shift+F";
  if (key === "closeTab") return "Ctrl+Shift+W";
  return mac ? legacy.replace(/^Ctrl\+Shift\+/, "Shift+Meta+").replace(/^Ctrl\+/, "Meta+") : legacy;
}

export function shortcutLabel(chord: string) {
  if (!isMac) return chord;
  const symbols: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
  return chord.split("+").map((part) => symbols[part] ?? part).join("");
}

export type Preferences = {
  appTheme: keyof typeof appThemes;
  terminalPalette: keyof typeof palettes;
  terminalFont: keyof typeof terminalFonts;
  uiFont: "jetbrains" | "system";
  size: number;
  windowMode: WindowMode;
  windowPreset: WindowPreset;
  windowCustomSize: WindowSize;
  rememberOnResize: boolean;
  networkProxy: string;
  shortcutClick: "paste" | "execute";
  hotkeyPlatform: "macos" | "other";
  updatePolicy: "download" | "notify" | "off";
  wheelZoom: boolean;
  suggest: boolean;
  hotkeys: Record<Shortcut, string>;
  terminal: typeof terminalDefaults;
  sftp: typeof sftpDefaults;
  ssh: typeof sshDefaults;
};
export const defaults: Preferences = {
  appTheme: "dark", terminalPalette: "monokai", terminalFont: "jetbrains", uiFont: "system", size: 13,
  shortcutClick: "paste", windowMode: "fit", windowPreset: "1920x1080", networkProxy: "",
  windowCustomSize: { width: 1440, height: 900 }, rememberOnResize: true,
  hotkeyPlatform: isMac ? "macos" : "other",
  updatePolicy: "download", wheelZoom: true, suggest: true,
  hotkeys: Object.fromEntries(shortcuts.map(({ key, default: chord }) => [key, defaultHotkey(key, chord)])) as Preferences["hotkeys"],
  terminal: terminalDefaults,
  sftp: sftpDefaults,
  ssh: sshDefaults,
};
export const clampSize = (size: number) => Math.min(28, Math.max(10, Math.round(size)));
function bounded(value: unknown, fallback: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : fallback;
}
function readColumns(value: unknown) {
  return Array.isArray(value) ? value.filter((column) => ["bytes", "modified", "type"].includes(column)) : ["bytes", "modified"];
}
export function readPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? "null") as (Partial<Preferences> & { theme?: keyof typeof palettes }) | null;
    if (!value) return defaults;
    const terminalPalette = value.terminalPalette ?? value.theme;
    const savedPreset = windowPresetGroups.flatMap(({ sizes }) => [...sizes]).find((preset) => preset === value.windowPreset);
    const { minWidth, minHeight, maxWidth, maxHeight } = windowLimits;
    let networkProxy = "";
    try { if (typeof value.networkProxy === "string") networkProxy = normalizeProxy(value.networkProxy); }
    catch { /* An invalid stored address uses the default connection. */ }
    return {
      appTheme: value.appTheme && Object.hasOwn(appThemes, value.appTheme) ? value.appTheme : defaults.appTheme,
      terminalPalette: terminalPalette && Object.hasOwn(palettes, terminalPalette) ? terminalPalette : defaults.terminalPalette,
      terminalFont: value.terminalFont && Object.hasOwn(terminalFonts, value.terminalFont) ? value.terminalFont : defaults.terminalFont,
      uiFont: value.uiFont === "jetbrains" ? "jetbrains" : defaults.uiFont,
      size: typeof value.size === "number" && Number.isFinite(value.size) ? clampSize(value.size) : defaults.size,
      shortcutClick: value.shortcutClick === "execute" ? "execute" : defaults.shortcutClick,
      windowMode: value.windowMode === "remember" || value.windowMode === "fixed" || value.windowMode === "fit"
        ? value.windowMode : savedPreset ? "fixed" : defaults.windowMode,
      windowPreset: value.windowPreset === "custom" ? "custom" : savedPreset ?? defaults.windowPreset,
      windowCustomSize: {
        width: Math.max(minWidth, bounded(value.windowCustomSize?.width, defaults.windowCustomSize.width, maxWidth)),
        height: Math.max(minHeight, bounded(value.windowCustomSize?.height, defaults.windowCustomSize.height, maxHeight)),
      },
      rememberOnResize: value.rememberOnResize !== false,
      networkProxy,
      hotkeyPlatform: defaults.hotkeyPlatform,
      updatePolicy: value.updatePolicy === "notify" || value.updatePolicy === "off" ? value.updatePolicy : defaults.updatePolicy,
      wheelZoom: value.wheelZoom !== false,
      suggest: value.suggest !== false,
      terminal: { ...terminalDefaults, ...value.terminal, scrollback: bounded(value.terminal?.scrollback, 5000, 50000),
        logEnabled: value.terminal?.logEnabled ?? Boolean(value.terminal?.logDirectory?.trim()),
        logDirectory: typeof value.terminal?.logDirectory === "string" ? value.terminal.logDirectory : "" },
      ssh: {
        username: typeof value.ssh?.username === "string" && value.ssh.username.trim() ? value.ssh.username.trim() : "root",
        port: Math.max(1, bounded(value.ssh?.port, 22, 65535)),
        timeout: Math.max(5, bounded(value.ssh?.timeout, 15, 120)),
        keepalive: bounded(value.ssh?.keepalive, 20, 300),
        keepaliveFailures: Math.max(1, bounded(value.ssh?.keepaliveFailures, 3, 20)),
      },
      sftp: { ...sftpDefaults, ...value.sftp,
        timeout: bounded(value.sftp?.timeout, 60, 600),
        localColumns: readColumns(value.sftp?.localColumns), remoteColumns: readColumns(value.sftp?.remoteColumns),
      },
      hotkeys: Object.fromEntries(shortcuts.map(({ key, default: original }) => {
        const saved = value.hotkeys?.[key];
        const previousDefault = value.hotkeyPlatform ? defaultHotkey(key, original, value.hotkeyPlatform === "macos") : original;
        return [key, typeof saved === "string" && saved !== previousDefault ? saved : defaultHotkey(key, original)];
      })) as Preferences["hotkeys"],
    };
  } catch { return defaults; }
}
export function keyChord(event: KeyboardEvent) {
  const punctuation: Record<string, string> = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  };
  if (event.isComposing || event.getModifierState("AltGraph")) return "";
  const supported = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|ARROW(?:LEFT|RIGHT|UP|DOWN)|HOME|END)$/;
  const character = event.key.toUpperCase();
  const key = punctuation[event.code] ?? (supported.test(character) ? character : /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1]);
  if (!key || (!event.ctrlKey && !event.altKey && !event.metaKey && !/^F\d+$/.test(key))) return "";
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta",
    key.length === 1 ? key : event.key].filter(Boolean).join("+");
}
