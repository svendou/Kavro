import type { ITheme } from "@xterm/xterm";

export const preferenceKey = "kavro-preferences";

export const palettes = {
  monokai: {
    name: "Monokai",
    terminal: {
      background: "#272822", foreground: "#f8f8f2", cursor: "#f8f8f0", selectionBackground: "#49483e",
      black: "#272822", red: "#f92672", green: "#a6e22e", yellow: "#e6db74", blue: "#66d9ef",
      magenta: "#ae81ff", cyan: "#a1efe4", white: "#f8f8f2", brightBlack: "#75715e",
      brightRed: "#ff6188", brightGreen: "#b7ed59", brightYellow: "#fcf394", brightBlue: "#78dce8",
      brightMagenta: "#c0a0ff", brightCyan: "#a1efe4", brightWhite: "#ffffff",
    },
  },
  graphite: {
    name: "深灰",
    terminal: { background: "#19191c", foreground: "#ececec", cursor: "#ececec",
      selectionBackground: "#505050", brightGreen: "#56df97", blue: "#608cdb", brightBlue: "#58bdfa" },
  },
} satisfies Record<string, { name: string; terminal: ITheme }>;

export const terminalFonts = {
  jetbrains: '"JetBrains Mono Variable", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", monospace',
  cascadia: '"Cascadia Mono", Consolas, "Microsoft YaHei UI", monospace',
  system: 'ui-monospace, "SFMono-Regular", Consolas, "Microsoft YaHei UI", monospace',
} as const;
export const shortcuts = [
  { key: "newHost", name: "新建 SSH 连接", default: "Ctrl+Shift+N" },
  { key: "find", name: "查找终端内容", default: "Ctrl+F" },
  { key: "commands", name: "显示快捷指令", default: "Ctrl+Shift+K" },
] as const;
export type Shortcut = (typeof shortcuts)[number]["key"];
export type Preferences = {
  theme: keyof typeof palettes;
  terminalFont: keyof typeof terminalFonts;
  uiFont: "jetbrains" | "system";
  size: number;
  wheelZoom: boolean;
  suggest: boolean;
  hotkeys: Record<Shortcut, string>;
};
export const defaults: Preferences = {
  theme: "monokai", terminalFont: "jetbrains", uiFont: "jetbrains", size: 13,
  wheelZoom: true, suggest: true,
  hotkeys: { newHost: "Ctrl+Shift+N", find: "Ctrl+F", commands: "Ctrl+Shift+K" },
};
export const clampSize = (size: number) => Math.min(28, Math.max(10, Math.round(size)));
export function readPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? "null") as Partial<Preferences> | null;
    if (!value) return defaults;
    return {
      theme: value.theme && Object.hasOwn(palettes, value.theme) ? value.theme : defaults.theme,
      terminalFont: value.terminalFont && Object.hasOwn(terminalFonts, value.terminalFont) ? value.terminalFont : defaults.terminalFont,
      uiFont: value.uiFont === "system" ? "system" : "jetbrains",
      size: typeof value.size === "number" && Number.isFinite(value.size) ? clampSize(value.size) : defaults.size,
      wheelZoom: value.wheelZoom !== false,
      suggest: value.suggest !== false,
      hotkeys: Object.fromEntries(shortcuts.map(({ key, default: original }) =>
        [key, typeof value.hotkeys?.[key] === "string" ? value.hotkeys[key] : original])) as Preferences["hotkeys"],
    };
  } catch { return defaults; }
}
export function keyChord(event: KeyboardEvent) {
  const key = event.key.toUpperCase();
  if ((!event.ctrlKey && !event.altKey && !event.metaKey) || !/^(?:[A-Z0-9]|F[1-9]|F1[0-2])$/.test(key)) return "";
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", key].filter(Boolean).join("+");
}
