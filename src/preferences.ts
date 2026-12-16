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
  system: { name: "系统" },
  dark: { name: "深色" },
  light: { name: "浅色" },
} as const;

export const glassStyles = {
  clear: { name: "高通透" },
  balanced: { name: "平衡" },
  frosted: { name: "磨砂" },
} as const;

export const palettes = {
  obsidian: {
    name: "Cold Obsidian",
    terminal: {
      background: "#0e1014", foreground: "#e2e8f0", cursor: "#2dd4bf", cursorAccent: "#0e1014",
      selectionBackground: "rgba(45, 212, 191, 0.25)",
      black: "#1e293b", red: "#f87171", green: "#4ade80", yellow: "#fbbf24", blue: "#38bdf8",
      magenta: "#c084fc", cyan: "#5eead4", white: "#e2e8f0", brightBlack: "#64748b",
      brightRed: "#fca5a5", brightGreen: "#86efac", brightYellow: "#fde047", brightBlue: "#7dd3fc",
      brightMagenta: "#d8b4fe", brightCyan: "#99f6e4", brightWhite: "#f8fafc",
    },
    directoryHighlight: { background: "#1b3d2c", foreground: "#86efac" },
  },
  ice: {
    name: "Crisp Ice",
    terminal: {
      background: "#fcfdff", foreground: "#1e293b", cursor: "#0d9488", cursorAccent: "#ffffff",
      selectionBackground: "rgba(13, 148, 136, 0.18)",
      black: "#0f172a", red: "#dc2626", green: "#15803d", yellow: "#b45309", blue: "#0284c7",
      magenta: "#9333ea", cyan: "#0f766e", white: "#475569", brightBlack: "#64748b",
      brightRed: "#ef4444", brightGreen: "#16a34a", brightYellow: "#d97706", brightBlue: "#2563eb",
      brightMagenta: "#a855f7", brightCyan: "#0d9488", brightWhite: "#1e293b",
    },
    directoryHighlight: { background: "#dcefea", foreground: "#166534" },
  },
  monokai: {
    name: "Monokai",
    terminal: {
      background: "#16181d", foreground: "#f8f8f2", cursor: "#f8f8f0", selectionBackground: "#49483e",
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
  dracula: {
    name: "Dracula",
    terminal: {
      background: "#282a36", foreground: "#f8f8f2", cursor: "#f8f8f2", selectionBackground: "#44475a",
      black: "#21222c", red: "#ff5555", green: "#50fa7b", yellow: "#f1fa8c",
      blue: "#bd93f9", magenta: "#ff79c6", cyan: "#8be9fd", white: "#f8f8f2",
      brightBlack: "#6272a4", brightRed: "#ff6e6e", brightGreen: "#69ff94", brightYellow: "#ffffa5",
      brightBlue: "#d6acff", brightMagenta: "#ff92df", brightCyan: "#a4ffff", brightWhite: "#ffffff",
    },
  },
  nord: {
    name: "Nord",
    terminal: {
      background: "#2e3440", foreground: "#d8dee9", cursor: "#d8dee9", selectionBackground: "#434c5e",
      black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b",
      blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
      brightBlack: "#4c566a", brightRed: "#bf616a", brightGreen: "#a3be8c", brightYellow: "#ebcb8b",
      brightBlue: "#81a1c1", brightMagenta: "#b48ead", brightCyan: "#8fbcbb", brightWhite: "#eceff4",
    },
  },
  oneDark: {
    name: "One Dark",
    terminal: {
      background: "#282c34", foreground: "#abb2bf", cursor: "#528bff", selectionBackground: "#3e4451",
      black: "#282c34", red: "#e06c75", green: "#98c379", yellow: "#e5c07b",
      blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#abb2bf",
      brightBlack: "#5c6370", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#e5c07b",
      brightBlue: "#61afef", brightMagenta: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#ffffff",
    },
  },
  tokyoNight: {
    name: "Tokyo Night",
    terminal: {
      background: "#1a1b26", foreground: "#c0caf5", cursor: "#c0caf5", selectionBackground: "#33467c",
      black: "#15161e", red: "#f7768e", green: "#9ece6a", yellow: "#e0af68",
      blue: "#7aa2f7", magenta: "#bb9af7", cyan: "#7dcfff", white: "#a9b1d6",
      brightBlack: "#414868", brightRed: "#f7768e", brightGreen: "#9ece6a", brightYellow: "#e0af68",
      brightBlue: "#7aa2f7", brightMagenta: "#bb9af7", brightCyan: "#7dcfff", brightWhite: "#c0caf5",
    },
  },
  gruvboxDark: {
    name: "Gruvbox Dark",
    terminal: {
      background: "#282828", foreground: "#ebdbb2", cursor: "#ebdbb2", selectionBackground: "#504945",
      black: "#282828", red: "#cc241d", green: "#98971a", yellow: "#d79921",
      blue: "#458588", magenta: "#b16286", cyan: "#689d6a", white: "#a89984",
      brightBlack: "#928374", brightRed: "#fb4934", brightGreen: "#b8bb26", brightYellow: "#fabd2f",
      brightBlue: "#83a598", brightMagenta: "#d3869b", brightCyan: "#8ec07c", brightWhite: "#ebdbb2",
    },
  },
  catppuccinMocha: {
    name: "Catppuccin Mocha",
    terminal: {
      background: "#1e1e2e", foreground: "#cdd6f4", cursor: "#f5e0dc", selectionBackground: "#45475a",
      black: "#45475a", red: "#f38ba8", green: "#a6e3a1", yellow: "#f9e2af",
      blue: "#89b4fa", magenta: "#f5c2e7", cyan: "#94e2d5", white: "#bac2de",
      brightBlack: "#585b70", brightRed: "#f38ba8", brightGreen: "#a6e3a1", brightYellow: "#f9e2af",
      brightBlue: "#89b4fa", brightMagenta: "#f5c2e7", brightCyan: "#94e2d5", brightWhite: "#a6adc8",
    },
  },
  solarizedDark: {
    name: "Solarized Dark",
    terminal: {
      background: "#002b36", foreground: "#839496", cursor: "#93a1a1", selectionBackground: "#073642",
      black: "#073642", red: "#dc322f", green: "#859900", yellow: "#b58900",
      blue: "#268bd2", magenta: "#d33682", cyan: "#2aa198", white: "#eee8d5",
      brightBlack: "#002b36", brightRed: "#cb4b16", brightGreen: "#586e75", brightYellow: "#657b83",
      brightBlue: "#839496", brightMagenta: "#6c71c4", brightCyan: "#93a1a1", brightWhite: "#fdf6e3",
    },
  },
  solarizedLight: {
    name: "Solarized Light",
    terminal: {
      background: "#fdf6e3", foreground: "#657b83", cursor: "#586e75", selectionBackground: "#eee8d5",
      black: "#073642", red: "#dc322f", green: "#859900", yellow: "#b58900",
      blue: "#268bd2", magenta: "#d33682", cyan: "#2aa198", white: "#eee8d5",
      brightBlack: "#002b36", brightRed: "#cb4b16", brightGreen: "#586e75", brightYellow: "#657b83",
      brightBlue: "#839496", brightMagenta: "#6c71c4", brightCyan: "#93a1a1", brightWhite: "#fdf6e3",
    },
  },
} satisfies Record<string, { name: string; terminal: ITheme; directoryHighlight?: { background: string; foreground: string } }>;

export const terminalLineHeight = 1.4;
export const terminalBoldWeight = 600;

export function terminalBaseColor(name: keyof typeof palettes) {
  return palettes[name].terminal.background;
}

export function terminalTheme(name: keyof typeof palettes): ITheme {
  const palette = palettes[name];
  const colors: ITheme = palette.terminal;
  const background = colors.background!;
  if ("directoryHighlight" in palette) {
    // The enhanced Bash directory colours use these two extended ANSI green slots.
    const extendedAnsi: string[] = [];
    extendedAnsi[22 - 16] = palette.directoryHighlight.background;
    extendedAnsi[114 - 16] = palette.directoryHighlight.foreground;
    return { ...colors, extendedAnsi };
  }
  return { ...colors, cursorAccent: background };
}

const terminalSystemFallback = '"SF Mono", "Cascadia Code", "PingFang SC", "Microsoft YaHei", "Noto Sans SC Variable", monospace';
const mapleTerminalFace = '"Maple Mono NF CN", ';
const jetBrainsTerminalFace = '"JetBrainsMono Nerd Font", ';
const terminalFallback = mapleTerminalFace + jetBrainsTerminalFace + terminalSystemFallback;

export const terminalFonts = {
  maple: { label: "Maple Mono NF CN", family: terminalFallback },
  jetbrainsNerd: { label: "JetBrainsMono Nerd Font", family: jetBrainsTerminalFace + mapleTerminalFace + terminalSystemFallback },
  meslo: { label: "MesloLGS NF", family: '"MesloLGS NF", ' + terminalFallback },
  geist: { label: "Geist Mono", family: '"Geist Mono Variable", ' + terminalFallback },
  jetbrains: { label: "JetBrains Mono", family: '"JetBrains Mono Variable", ' + terminalFallback },
  fira: { label: "Fira Code", family: '"Fira Code Variable", ' + terminalFallback },
  plex: { label: "IBM Plex Mono", family: '"IBM Plex Mono", ' + terminalFallback },
  cascadia: { label: "Cascadia Mono", family: '"Cascadia Mono", ' + terminalFallback },
  system: { label: "系统等宽字体", family: 'ui-monospace, ' + terminalFallback },
} as const;

export function terminalFontWeight(palette: keyof typeof palettes) {
  return palette === "ice" || palette === "light" || palette === "solarizedLight" ? 500 : 400;
}
export const shortcuts = [
  { group: "基础", key: "newHost", name: "新建 SSH 连接", default: "Ctrl+Shift+N" },
  { group: "基础", key: "find", name: "查找终端内容", default: "Ctrl+F" },
  { group: "基础", key: "commands", name: "显示快捷指令", default: "Ctrl+Shift+K" },
  { group: "基础", key: "assets", name: "显示或隐藏资产列表", default: "Ctrl+Shift+B" },
  { group: "基础", key: "refresh", name: "刷新文件目录", default: "F5" },
  { group: "基础", key: "files", name: "展开或收起文件传输", default: "Ctrl+J" },
  { group: "基础", key: "monitor", name: "展开或收起主机监控", default: "Ctrl+I" },
  { group: "基础", key: "palette", name: "打开命令面板", default: "Ctrl+K" },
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
  copyOnSelect: true, autoReconnect: false, enhanced: true, followFileColors: true, compactPrompt: true, history: true, gpuAcceleration: false, localEcho: false,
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
  newHost: "Shift+Meta+N", find: "Meta+F", commands: "Shift+Meta+K", assets: "Meta+B",
  refresh: "Meta+R", fullscreen: "Ctrl+Meta+F", newWindow: "Shift+Meta+H",
  closeTab: "Meta+W", newTab: "Meta+T", splitRight: "Meta+D", splitDown: "Shift+Meta+D",
};
export function defaultHotkey(key: Shortcut, legacy: string, mac = isMac) {
  const macDefault = mac && macHotkeys[key];
  if (macDefault) return macDefault;
  if (key === "assets") return "Ctrl+B";
  if (key === "find") return "Ctrl+Shift+F";
  if (key === "closeTab") return "Ctrl+Shift+W";
  return mac ? legacy.replace(/^Ctrl\+Shift\+/, "Shift+Meta+").replace(/^Ctrl\+/, "Meta+") : legacy;
}

export function terminalShortcut(key: Shortcut, binding: string) {
  if (isMac || !["assets", "files", "monitor", "palette"].includes(key) || !/^Ctrl\+[BIJK]$/.test(binding)) return undefined;
  return binding.replace("Ctrl+", key === "assets" ? "Ctrl+Shift+" : "Ctrl+Alt+");
}

export function availableTerminalShortcut(key: Shortcut, hotkeys: Preferences["hotkeys"]) {
  const alternate = terminalShortcut(key, hotkeys[key]);
  return alternate && !Object.values(hotkeys).includes(alternate) ? alternate : undefined;
}

function readHotkeys(value: Partial<Preferences>) {
  const hotkeys = { ...defaults.hotkeys };
  const changedDefaults: Shortcut[] = ["assets", "commands", "files", "monitor", "palette"];
  const explicit = new Set<Shortcut>();
  for (const { key, default: original } of shortcuts) {
    const saved = value.hotkeys?.[key];
    if (typeof saved !== "string") continue;
    let previousDefault = value.hotkeyPlatform ? defaultHotkey(key, original, value.hotkeyPlatform === "macos") : original;
    if (value.hotkeyVersion !== defaults.hotkeyVersion) {
      if (key === "assets" && value.hotkeyPlatform !== "macos") previousDefault = "Ctrl+Shift+B";
      if (key === "commands" && value.hotkeyPlatform === "macos") previousDefault = "Meta+K";
    }
    if (saved !== previousDefault || (value.hotkeyVersion === defaults.hotkeyVersion && value.hotkeyPlatform === defaults.hotkeyPlatform)) {
      hotkeys[key] = saved;
      explicit.add(key);
    }
  }
  for (const key of changedDefaults) {
    if (!explicit.has(key) && [...explicit].some((other) => hotkeys[other] === hotkeys[key])) hotkeys[key] = "";
  }
  return hotkeys;
}

export function shortcutLabel(chord: string) {
  if (!isMac) return chord;
  const symbols: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
  return chord.split("+").map((part) => symbols[part] ?? part).join("");
}

export type Preferences = {
  density: "compact" | "standard" | "relaxed";
  appTheme: keyof typeof appThemes;
  glassStyle: keyof typeof glassStyles;
  terminalPalette: keyof typeof palettes;
  lightTerminal: boolean;
  terminalFont: keyof typeof terminalFonts;
  size: number;
  windowMode: WindowMode;
  windowPreset: WindowPreset;
  windowCustomSize: WindowSize;
  rememberOnResize: boolean;
  networkProxy: string;
  shortcutClick: "paste" | "execute";
  hotkeyPlatform: "macos" | "other";
  hotkeyVersion: 2;
  updatePolicy: "download" | "notify" | "off";
  wheelZoom: boolean;
  suggest: boolean;
  hotkeys: Record<Shortcut, string>;
  terminal: typeof terminalDefaults;
  sftp: typeof sftpDefaults;
  ssh: typeof sshDefaults;
};
export const defaults: Preferences = {
  density: "standard", appTheme: "dark", glassStyle: "balanced", terminalPalette: "obsidian", lightTerminal: false, terminalFont: "maple", size: 13.5,
  shortcutClick: "paste", windowMode: "fit", windowPreset: "1920x1080", networkProxy: "",
  windowCustomSize: { width: 1440, height: 900 }, rememberOnResize: true,
  hotkeyPlatform: isMac ? "macos" : "other",
  hotkeyVersion: 2,
  updatePolicy: "download", wheelZoom: true, suggest: true,
  hotkeys: Object.fromEntries(shortcuts.map(({ key, default: chord }) => [key, defaultHotkey(key, chord)])) as Preferences["hotkeys"],
  terminal: terminalDefaults,
  sftp: sftpDefaults,
  ssh: sshDefaults,
};
export function activeTerminalPalette(preferences: Preferences, dark: boolean) {
  return !dark && preferences.lightTerminal ? "ice" : preferences.terminalPalette;
}

export const terminalSizeLimits = { min: 10, max: 28 };
export const clampSize = (size: number) => Math.min(terminalSizeLimits.max, Math.max(terminalSizeLimits.min, Math.round(size * 2) / 2));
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
    // The old WebGL flag was persisted with a default of true. Only the new option is explicit.
    const { webgl: _legacyWebgl, ...terminal } = (value.terminal ?? {}) as Partial<Preferences["terminal"]> & { webgl?: boolean };
    return {
      density: value.density === "compact" || value.density === "relaxed" ? value.density : "standard",
      appTheme: value.appTheme && Object.hasOwn(appThemes, value.appTheme) ? value.appTheme : defaults.appTheme,
      glassStyle: value.glassStyle && Object.hasOwn(glassStyles, value.glassStyle) ? value.glassStyle : defaults.glassStyle,
      terminalPalette: terminalPalette && Object.hasOwn(palettes, terminalPalette) ? terminalPalette : defaults.terminalPalette,
      lightTerminal: value.lightTerminal === true,
      terminalFont: value.terminalFont && Object.hasOwn(terminalFonts, value.terminalFont) ? value.terminalFont : defaults.terminalFont,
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
      hotkeyVersion: defaults.hotkeyVersion,
      updatePolicy: value.updatePolicy === "notify" || value.updatePolicy === "off" ? value.updatePolicy : defaults.updatePolicy,
      wheelZoom: value.wheelZoom !== false,
      suggest: value.suggest !== false,
      terminal: { ...terminalDefaults, ...terminal, followFileColors: typeof terminal.followFileColors === "boolean" ? terminal.followFileColors : terminalDefaults.followFileColors, compactPrompt: typeof terminal.compactPrompt === "boolean" ? terminal.compactPrompt : terminalDefaults.compactPrompt, gpuAcceleration: terminal.gpuAcceleration === true, scrollback: bounded(value.terminal?.scrollback, 5000, 50000),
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
      hotkeys: readHotkeys(value),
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
