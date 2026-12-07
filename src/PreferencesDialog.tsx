import { useEffect, useState } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Copy } from "lucide-react";
import { appThemes, defaults, keyChord, palettes, shortcuts, terminalFonts } from "./preferences";
import type { Preferences, Shortcut } from "./preferences";
import { IconButton, Modal, SelectField } from "./ui";
import { GitHubSync } from "./GitHubSync";
import { message, request } from "./data";
import { finishConfigWrites } from "./settings";

export function PreferencesDialog({ value, update, close, initialPage = "theme" }: {
  value: Preferences; update: (next: Preferences) => void; close: () => void; initialPage?: "theme" | "sync";
}) {
  const [page, setPage] = useState<string>(initialPage);
  const [capture, setCapture] = useState<Shortcut>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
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
      if (selected) { setPath(selected); setCopied(false); }
    } catch (failure) {
      setError(message(failure));
    } finally {
      setMoving(false);
    }
  }
  const mountedTab = (key: string) => {
    setPage(key);
    setCopied(false);
    setCapture(undefined);
    setError("");
  };
  const sections = [["theme", "主题配色"], ["palette", "终端配色"], ["font", "字体"], ["terminal", "终端"], ["sftp", "SFTP"], ["keys", "快捷键"], ["sync", "GitHub 同步"], ["config", "配置文件"]];

  return <Modal title="设置" dismiss={close} dismissOnBackdrop={!moving}>
    <div className="settings-layout">
      <nav className="settings-tabs" aria-label="设置分类">{sections.map(([key, label]) =>
        <button type="button" key={key} className={page === key ? "selected" : ""} aria-pressed={page === key}
          onClick={() => mountedTab(key)}>{label}</button>)}</nav>
      <section className="settings-content">
        {page === "theme" && <>
          <h3>主题配色</h3>
          {Object.entries(appThemes).map(([key, theme]) => <button type="button" key={key}
            className={"theme-choice" + (value.appTheme === key ? " selected" : "")} aria-pressed={value.appTheme === key}
            onClick={() => update({ ...value, appTheme: key as Preferences["appTheme"] })}>
            <span>{theme.name}</span><span className="palette-dots" aria-hidden="true">
              {theme.swatches.map((color) => <i key={color} style={{ backgroundColor: color }} />)}
            </span>
          </button>)}
        </>}
        {page === "palette" && <>
          <h3>终端配色</h3>
          {Object.entries(palettes).map(([key, palette]) => <button type="button" key={key}
            className={"theme-choice" + (value.terminalPalette === key ? " selected" : "")} aria-pressed={value.terminalPalette === key}
            onClick={() => update({ ...value, terminalPalette: key as Preferences["terminalPalette"] })}>
            <span>{palette.name}</span><span className="palette-dots" aria-hidden="true">
              {Object.values(palette.terminal).slice(0, 8).map((color, index) => <i key={index} style={{ backgroundColor: color }} />)}
            </span>
          </button>)}
        </>}
        {page === "font" && <>
          <h3>字体</h3>
          <div className="settings-field"><span>界面字体</span><SelectField label="界面字体" value={value.uiFont}
            change={(uiFont) => update({ ...value, uiFont: uiFont as Preferences["uiFont"] })}
            options={[{ value: "jetbrains", label: "JetBrains Mono" }, { value: "system", label: "系统字体" }]} /></div>
          <div className="settings-field"><span>终端字体</span><SelectField label="终端字体" value={value.terminalFont}
            change={(terminalFont) => update({ ...value, terminalFont: terminalFont as keyof typeof terminalFonts })}
            options={[{ value: "jetbrains", label: "JetBrains Mono" }, { value: "fira", label: "Fira Code" },
              { value: "plex", label: "IBM Plex Mono" }, { value: "cascadia", label: "Cascadia Mono / Consolas" },
              { value: "system", label: "系统等宽字体" }]} /></div>
          <label>终端字号 <output>{value.size} px</output>
            <input type="range" min={10} max={28} value={value.size} onChange={(event) => update({ ...value, size: Number(event.target.value) })} /></label>
        </>}
        {page === "terminal" && <>
          <h3>终端</h3>
          <div className="settings-options">
            <label className="checkbox"><input type="checkbox" checked={value.wheelZoom}
              onChange={(event) => update({ ...value, wheelZoom: event.target.checked })} />Ctrl + 滚轮缩放</label>
            <label className="checkbox"><input type="checkbox" checked={value.suggest}
              onChange={(event) => update({ ...value, suggest: event.target.checked })} />命令建议</label>
            {([["copyOnSelect", "选中后自动复制"], ["autoReconnect", "意外断开后自动重连"],
              ["enhanced", "Bash 终端增强"], ["history", "使用会话历史提供建议"],
              ["webgl", "WebGL 渲染"], ["bell", "终端提示音"], ["ctrlV", "Ctrl+V 粘贴"],
              ["preserveClear", "清屏时保留回滚记录"]] as const).map(([key, name]) =>
              <label key={key} className="checkbox"><input type="checkbox" checked={value.terminal[key]}
                onChange={(event) => update({ ...value, terminal: { ...value.terminal, [key]: event.target.checked } })} />{name}</label>)}
          </div>
          <p className="muted">Bash 增强和 WebGL 设置在新会话中生效。</p>
          {([["middleClick", "鼠标中键"], ["rightClick", "鼠标右键"]] as const).map(([key, name]) =>
            <div className="settings-field" key={key}><span>{name}</span><SelectField label={name} value={value.terminal[key]}
              change={(action) => update({ ...value, terminal: { ...value.terminal, [key]: action } })}
              options={[{ value: "none", label: "无操作" }, { value: "menu", label: "显示菜单" }, { value: "copy", label: "复制选区" }, { value: "paste", label: "粘贴" }]} /></div>)}
          <label>终端日志目录<input key={value.terminal.logDirectory} defaultValue={value.terminal.logDirectory} placeholder="留空关闭日志记录"
            onBlur={(event) => {
              const logDirectory = event.target.value.trim();
              if (logDirectory !== value.terminal.logDirectory) update({ ...value, terminal: { ...value.terminal, logDirectory } });
            }} /></label>
          <label>最大缓存行数<input type="number" min={0} max={50000} step={100} value={value.terminal.scrollback}
            onChange={(event) => update({ ...value, terminal: { ...value.terminal, scrollback: Math.min(50000, Math.max(0, Math.floor(Number(event.target.value)))) } })} /></label>
        </>}
        {page === "sftp" && <>
          <h3>SFTP</h3>
          <div className="settings-options">
            <label className="checkbox"><input type="checkbox" checked={value.sftp.follow}
              onChange={(event) => update({ ...value, sftp: { ...value.sftp, follow: event.target.checked } })} />跟随 SSH 目录</label>
            <label className="checkbox"><input type="checkbox" checked={value.sftp.hidden}
              onChange={(event) => update({ ...value, sftp: { ...value.sftp, hidden: event.target.checked } })} />显示隐藏文件</label>
          </div>
          <div className="settings-field"><span>文件列表布局</span><SelectField label="文件列表布局" value={value.sftp.layout}
            change={(layout) => update({ ...value, sftp: { ...value.sftp, layout: layout as Preferences["sftp"]["layout"] } })}
            options={[{ value: "side", label: "左右" }, { value: "stack", label: "上下" }, { value: "remote", label: "仅远端" }]} /></div>
          <div className="settings-field"><span>双击远端文件</span><SelectField label="双击远端文件" value={value.sftp.openFile}
            change={(openFile) => update({ ...value, sftp: { ...value.sftp, openFile: openFile as Preferences["sftp"]["openFile"] } })}
            options={[{ value: "edit", label: "使用内置编辑器" }, { value: "download", label: "下载到本地目录" }]} /></div>
          <label>默认本地目录<input key={value.sftp.localPath} defaultValue={value.sftp.localPath} placeholder="留空使用用户目录"
            onBlur={(event) => { const localPath = event.target.value.trim(); if (localPath !== value.sftp.localPath) update({ ...value, sftp: { ...value.sftp, localPath } }); }} /></label>
          <label>目录读取超时（秒）<input type="number" min={0} max={600} value={value.sftp.timeout}
            onChange={(event) => update({ ...value, sftp: { ...value.sftp, timeout: Math.min(600, Math.max(0, Math.floor(Number(event.target.value)))) } })} /></label>
          <span className="muted">0 表示不限制读取时间。</span>
          {([["localColumns", "本地列表"], ["remoteColumns", "远端列表"]] as const).map(([key, name]) =>
            <fieldset className="settings-column-options" key={key}><legend>{name}</legend>
              {([["bytes", "大小"], ["modified", "修改时间"], ["type", "类型"]] as const).map(([column, label]) =>
                <label className="checkbox" key={column}><input type="checkbox" checked={value.sftp[key].includes(column)}
                  onChange={(event) => update({ ...value, sftp: { ...value.sftp, [key]: event.target.checked
                    ? [...value.sftp[key], column] : value.sftp[key].filter((item) => item !== column) } })} />{label}</label>)}
            </fieldset>)}
        </>}
        {page === "keys" && <>
          <h3>快捷键</h3>
          {["基础", "窗口", "分屏", "标签"].map((group) => <section key={group} className="key-group">
            <h4>{group}</h4>
            {group === "基础" && <div className="key-row"><span>保存文件编辑</span><kbd>Ctrl / ⌘ + S</kbd></div>}
            {group === "窗口" && <div className="key-row"><span>关闭弹窗</span><kbd>Esc</kbd></div>}
            {shortcuts.filter((shortcut) => shortcut.group === group).map(({ key, name }) => <div key={key} className="key-row"><span>{name}</span>
            <button type="button" className={capture === key ? "pill key-binding recording" : "pill key-binding"} aria-label={name + "快捷键"}
              onClick={() => { setCapture(key); setError(""); }} onBlur={() => setCapture(undefined)}
              onKeyDown={(event) => {
                if (capture !== key || event.key === "Tab") return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key === "Escape") { setCapture(undefined); return; }
                const chord = keyChord(event.nativeEvent);
                if (!chord) return;
                if (Object.entries(value.hotkeys).some(([other, bind]) => other !== key && bind === chord)
                  || /^Alt\+[1-9]$/.test(chord)
                  || ["Ctrl+Shift+C", "Ctrl+Shift+V", "Meta+C", "Meta+V", "Ctrl+C", "Ctrl+V"].includes(chord)) {
                  setError("该按键已被使用");
                  return;
                }
                update({ ...value, hotkeys: { ...value.hotkeys, [key]: chord } });
                setCapture(undefined);
              }}>{capture === key ? "按下组合键" : <kbd>{value.hotkeys[key]}</kbd>}</button>
          </div>)}
            {group === "标签" && <div className="key-row"><span>切换到指定标签</span><kbd>Alt + 1–9</kbd></div>}
          </section>)}
          <p className="muted">终端复制 / 粘贴 · Ctrl+Shift+C / Ctrl+Shift+V（macOS 使用 ⌘C / ⌘V）</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button type="button" className="pill" onClick={() => update({ ...value, hotkeys: defaults.hotkeys })}>恢复默认快捷键</button>
        </>}
        {page === "sync" && <GitHubSync />}
        {page === "config" && <>
          <h3>用户数据目录</h3>
          {path && <div className="active-config-path">
            <code>{path}</code>
            <IconButton label="复制路径" onClick={() => {
              setError("");
              void writeText(path).then(() => setCopied(true)).catch((failure) => setError(message(failure)));
            }}><Copy size={15} /></IconButton>
          </div>}
          <div className="sync-method">
            <button type="button" className="pill primary" disabled={moving} onClick={() => void chooseFolder()}>选择文件夹</button>
            <button type="button" className="pill" disabled={moving} onClick={() => {
              setError("");
              void request("reveal_config").catch((failure) => setError(message(failure)));
            }}>打开配置文件位置</button>
          </div>
          {copied && <p className="muted" role="status">路径已复制</p>}
          {error && <p className="inline-error" role="alert">{error}</p>}
        </>}
      </section>
    </div>
  </Modal>;
}
