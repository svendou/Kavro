import { useEffect, useState } from "react";
import { defaults, keyChord, palettes, shortcuts, terminalFonts } from "./preferences";
import type { Preferences, Shortcut } from "./preferences";
import { Modal } from "./ui";
import { GitHubSync } from "./GitHubSync";
import { message, request } from "./data";
import { finishConfigWrites } from "./settings";

export function PreferencesDialog({ value, update, close }: {
  value: Preferences; update: (next: Preferences) => void; close: () => void;
}) {
  const [page, setPage] = useState("theme");
  const [capture, setCapture] = useState<Shortcut>();
  const [error, setError] = useState("");
  const [path, setPath] = useState("");
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (page !== "config") return;
    void request<string>("config_path").then(setPath).catch((failure) => setError(message(failure)));
  }, [page]);
  async function chooseFolder() {
    setError("");
    setMoving(true);
    try {
      await finishConfigWrites();
      const selected = await request<string | null>("choose_config_location");
      if (selected) setPath(selected);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setMoving(false);
    }
  }
  const mountedTab = (key: string) => {
    setPage(key);
    setCapture(undefined);
    setError("");
  };
  const sections = [["theme", "主题"], ["font", "字体"], ["keys", "快捷键"], ["sync", "GitHub 同步"], ["config", "配置文件"]];

  return <Modal title="设置" dismiss={close}>
    <div className="settings-layout">
      <nav className="settings-tabs" aria-label="设置分类">{sections.map(([key, label]) =>
        <button type="button" key={key} className={page === key ? "selected" : ""} aria-pressed={page === key}
          onClick={() => mountedTab(key)}>{label}</button>)}</nav>
      <section className="settings-content">
        {page === "theme" && <>
          <h3>主题</h3>
          {Object.entries(palettes).map(([key, palette]) => <button type="button" key={key}
            className={"theme-choice" + (value.theme === key ? " selected" : "")} aria-pressed={value.theme === key}
            onClick={() => update({ ...value, theme: key as Preferences["theme"] })}>
            <span>{palette.name}</span><span className="palette-dots" aria-hidden="true">
              {Object.values(palette.terminal).slice(0, 8).map((color, index) => <i key={index} style={{ backgroundColor: color }} />)}
            </span>
          </button>)}
        </>}
        {page === "font" && <>
          <h3>字体</h3>
          <label>界面字体<select value={value.uiFont} onChange={(event) => update({ ...value, uiFont: event.target.value as Preferences["uiFont"] })}>
            <option value="jetbrains">JetBrains Mono</option><option value="system">系统字体</option></select></label>
          <label>终端字体<select value={value.terminalFont} onChange={(event) => update({ ...value, terminalFont: event.target.value as keyof typeof terminalFonts })}>
            <option value="jetbrains">JetBrains Mono</option><option value="cascadia">Cascadia Mono / Consolas</option><option value="system">系统等宽字体</option>
          </select></label>
          <label>终端字号 <output>{value.size} px</output>
            <input type="range" min={10} max={28} value={value.size} onChange={(event) => update({ ...value, size: Number(event.target.value) })} /></label>
        </>}
        {page === "keys" && <>
          <h3>快捷键</h3>
          <label className="checkbox"><input type="checkbox" checked={value.wheelZoom}
            onChange={(event) => update({ ...value, wheelZoom: event.target.checked })} />Ctrl + 滚轮缩放终端</label>
          <label className="checkbox"><input type="checkbox" checked={value.suggest}
            onChange={(event) => update({ ...value, suggest: event.target.checked })} />命令建议</label>
          {shortcuts.map(({ key, name }) => <div key={key} className="key-row"><span>{name}</span>
            <button type="button" className="pill" aria-label={name + "快捷键"}
              onClick={() => { setCapture(key); setError(""); }} onBlur={() => setCapture(undefined)}
              onKeyDown={(event) => {
                if (capture !== key || event.key === "Tab") return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key === "Escape") { setCapture(undefined); return; }
                const chord = keyChord(event.nativeEvent);
                if (!chord) return;
                if (Object.entries(value.hotkeys).some(([other, bind]) => other !== key && bind === chord)
                  || ["Ctrl+Shift+C", "Ctrl+Shift+V", "Meta+C", "Meta+V", "Ctrl+C", "Ctrl+V"].includes(chord)) {
                  setError("该按键已被使用");
                  return;
                }
                update({ ...value, hotkeys: { ...value.hotkeys, [key]: chord } });
                setCapture(undefined);
              }}>{capture === key ? "按下组合键" : value.hotkeys[key]}</button>
          </div>)}
          <p className="muted">终端复制 / 粘贴 · Ctrl+Shift+C / Ctrl+Shift+V（macOS 使用 ⌘C / ⌘V）</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button type="button" className="pill" onClick={() => update({ ...value, hotkeys: defaults.hotkeys, wheelZoom: true, suggest: true })}>恢复默认快捷键</button>
        </>}
        {page === "sync" && <GitHubSync />}
        {page === "config" && <>
          <h3>用户数据目录</h3>
          {path && <code className="active-config-path">{path}</code>}
          <button type="button" className="pill primary" disabled={moving} onClick={() => void chooseFolder()}>选择文件夹</button>
          <button type="button" className="pill" onClick={() => {
            setError("");
            void request("reveal_config").catch((failure) => setError(message(failure)));
          }}>打开配置文件位置</button>
          {error && <p className="inline-error" role="alert">{error}</p>}
        </>}
      </section>
    </div>
  </Modal>;
}
