import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { AppWindow, Copy, FileCog, FolderOpen, Github, Keyboard, Network, Palette, Server, SquareTerminal } from "lucide-react";
import { appThemes, defaults, isMac, keyChord, normalizeProxy, palettes, shortcutLabel, shortcuts, terminalFonts, windowPresetGroups } from "./preferences";
import type { Preferences, Shortcut, WindowPreset } from "./preferences";
import { IconButton, Modal, SelectField } from "./ui";
import { GitHubSync } from "./GitHubSync";
import { message, request } from "./data";
import { finishConfigWrites, initConfig } from "./settings";

const settingsCategories = [
  { label: "工作台", pages: [
    { id: "theme", label: "外观与字体", icon: Palette },
    { id: "window", label: "窗口", icon: AppWindow },
    { id: "terminal", label: "终端", icon: SquareTerminal },
    { id: "keys", label: "快捷键", icon: Keyboard },
  ] },
  { label: "连接", pages: [
    { id: "ssh", label: "SSH 连接", icon: Server },
    { id: "sftp", label: "SFTP", icon: FolderOpen },
    { id: "network", label: "网络", icon: Network },
  ] },
  { label: "数据", pages: [
    { id: "sync", label: "GitHub 同步", icon: Github },
    { id: "config", label: "配置与更新", icon: FileCog },
  ] },
] as const;
const settingsPages = settingsCategories.flatMap((group) => [...group.pages]);
type SettingsPage = typeof settingsPages[number]["id"];

function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="settings-section">
    <h3>{title}</h3>
    <div className="settings-group">{children}</div>
  </section>;
}

export function PreferencesDialog({ value, update, close, initialPage = "theme" }: {
  value: Preferences; update: (next: Preferences) => void; close: () => void; initialPage?: "theme" | "sync";
}) {
  const [page, setPage] = useState<SettingsPage>(initialPage);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => { if (viewport.current) viewport.current.scrollTop = 0; }, [page]);
  const [capture, setCapture] = useState<Shortcut>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [path, setPath] = useState("");
  const [defaultLogDirectory, setDefaultLogDirectory] = useState("");
  const [logPathError, setLogPathError] = useState("");
  useEffect(() => {
    if (page !== "terminal") return;
    let current = true;
    void request<string>("default_terminal_log_directory").then((directory) => {
      if (current) setDefaultLogDirectory(directory);
    }).catch((failure) => { if (current) setLogPathError(message(failure)); });
    return () => { current = false; };
  }, [page]);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (page !== "config") return;
    void request<string>("config_path").then(setPath).catch((failure) => setError(message(failure)));
  }, [page]);
  async function chooseFolder(reset = false) {
    setError("");
    setMoving(true);
    try {
      await finishConfigWrites();
      const selected = await request<string | null>("choose_config_location", { reset });
      if (selected) {
        await initConfig();
        window.dispatchEvent(new Event("kavro-config-restored"));
        setPath(selected);
        setCopied(false);
      }
    } catch (failure) {
      setError(message(failure));
    } finally {
      setMoving(false);
    }
  }
  const mountedTab = (key: SettingsPage) => {
    setPage(key);
    setCopied(false);
    setCapture(undefined);
    setError("");
  };
  const selected = settingsPages.find(({ id }) => id === page)!;

  return <Modal title="设置" dismiss={close} dismissOnBackdrop={!moving}>
    <div className="settings-layout">
      <nav className="settings-tabs" aria-label="设置分类">
        {settingsCategories.map(({ label, pages }) => <div className="settings-nav-group" key={label}>
          <span>{label}</span>
          {pages.map(({ id, label: name, icon: Icon }) => <button type="button" key={id}
            className={page === id ? "selected" : ""} aria-current={page === id ? "page" : undefined}
            data-modal-focus={page === id || undefined} onClick={() => mountedTab(id)}><Icon size={17} aria-hidden="true" />{name}</button>)}
        </div>)}
      </nav>
      <section className="settings-pane" aria-labelledby="settings-page-title">
        <header className="settings-page-header"><selected.icon size={22} aria-hidden="true" /><h2 id="settings-page-title">{selected.label}</h2></header>
        <div className="settings-content" ref={viewport}>
        {page === "theme" && <>
          <SettingSection title="主题配色">
          <div className="theme-options">{Object.entries(appThemes).map(([key, theme]) => <button type="button" key={key}
            className={"theme-choice" + (value.appTheme === key ? " selected" : "")} aria-pressed={value.appTheme === key}
            onClick={() => update({ ...value, appTheme: key as Preferences["appTheme"] })}>
            <span>{theme.name}</span><span className="palette-dots" aria-hidden="true">
              {theme.swatches.map((color) => <i key={color} style={{ backgroundColor: color }} />)}
            </span>
          </button>)}</div>
          </SettingSection>
          <SettingSection title="终端配色">
          <div className="theme-options">{Object.entries(palettes).map(([key, palette]) => <button type="button" key={key}
            className={"theme-choice" + (value.terminalPalette === key ? " selected" : "")} aria-pressed={value.terminalPalette === key}
            onClick={() => update({ ...value, terminalPalette: key as Preferences["terminalPalette"] })}>
            <span>{palette.name}</span><span className="palette-dots" aria-hidden="true">
              {(["red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const)
                .map((color) => <i key={color} style={{ backgroundColor: palette.terminal[color] }} />)}
            </span>
          </button>)}</div>
          </SettingSection>
          <SettingSection title="字体">
          <div className="settings-field"><span>界面字体</span><SelectField label="界面字体" value={value.uiFont}
            change={(uiFont) => update({ ...value, uiFont: uiFont as Preferences["uiFont"] })}
            options={[{ value: "jetbrains", label: "JetBrains Mono" }, { value: "system", label: "系统字体" }]} /></div>
          <div className="settings-field"><span>终端字体</span><SelectField label="终端字体" value={value.terminalFont}
            change={(terminalFont) => update({ ...value, terminalFont: terminalFont as keyof typeof terminalFonts })}
            options={[{ value: "jetbrains", label: "JetBrains Mono" }, { value: "fira", label: "Fira Code" },
              { value: "plex", label: "IBM Plex Mono" }, { value: "cascadia", label: "Cascadia Mono / Consolas" },
              { value: "system", label: "系统等宽字体" }]} /></div>
          <label className="settings-row">终端字号
            <span className="settings-range">
              <input type="range" min={10} max={28} value={value.size} onChange={(event) => update({ ...value, size: Number(event.target.value) })} />
              <output>{value.size} px</output>
            </span>
          </label>
          </SettingSection>
        </>}
        {page === "ssh" && <>
          <SettingSection title="连接默认值">
          <label className="settings-row">默认用户名<input key={value.ssh.username} defaultValue={value.ssh.username}
            onBlur={(event) => update({ ...value, ssh: { ...value.ssh, username: event.target.value.trim() || defaults.ssh.username } })} /></label>
          {([["port", "默认端口", 1, 65535], ["timeout", "握手和认证超时（秒）", 5, 120],
            ["keepalive", "心跳间隔（秒，0 关闭）", 0, 300], ["keepaliveFailures", "容许心跳失败次数", 1, 20]] as const)
            .map(([key, label, min, max]) => <label className="settings-row" key={key}>{label}
              <input type="number" min={min} max={max} key={value.ssh[key]} defaultValue={value.ssh[key]}
                onBlur={(event) => {
                  const next = event.target.valueAsNumber;
                  const number = Number.isFinite(next) ? Math.min(max, Math.max(min, Math.floor(next))) : value.ssh[key];
                  event.target.value = String(number);
                  if (number !== value.ssh[key]) update({ ...value, ssh: { ...value.ssh, [key]: number } });
                }} />
            </label>)}
          <label className="checkbox"><input type="checkbox" checked={value.terminal.autoReconnect}
            onChange={(event) => update({ ...value, terminal: { ...value.terminal, autoReconnect: event.target.checked } })} />意外断开后自动重连</label>
          </SettingSection>
        </>}
        {page === "window" && <SettingSection title="窗口大小">
          <label className="settings-row">尺寸预设
            <select className="mono" value={value.windowPreset} onChange={(event) =>
              update({ ...value, windowPreset: event.target.value as WindowPreset })}>
              <option value="fit">适应屏幕（默认）</option>
              {windowPresetGroups.map(({ label, sizes }) => <optgroup key={label} label={label}>
                {sizes.map((size) => <option key={size} value={size}>{size.replace("x", " × ")}</option>)}
              </optgroup>)}
            </select>
          </label>
          <p className="muted">打开窗口时按所在显示器的可用空间和缩放比例自动调整。手动预设会保存在本机，超出屏幕时会缩小以适应。</p>
        </SettingSection>}
        {page === "terminal" && <>
          <SettingSection title="终端显示">
          <div className="settings-field"><span>光标形状</span><SelectField label="光标形状" value={value.terminal.cursorStyle}
            change={(cursorStyle) => update({ ...value, terminal: { ...value.terminal, cursorStyle: cursorStyle as Preferences["terminal"]["cursorStyle"] } })}
            options={[{ value: "bar", label: "竖线" }, { value: "block", label: "方块" }, { value: "underline", label: "下划线" }]} /></div>
          <label className="settings-row">最大缓存行数<input type="number" min={0} max={50000} step={100} value={value.terminal.scrollback}
            onChange={(event) => update({ ...value, terminal: { ...value.terminal, scrollback: Math.min(50000, Math.max(0, Math.floor(Number(event.target.value)))) } })} /></label>
          <div className="settings-options">
            {([["webgl", "WebGL 渲染"], ["bell", "终端提示音"], ["cursorBlink", "光标闪烁"], ["preserveClear", "清屏时保留回滚记录"]] as const).map(([key, name]) =>
              <label key={key} className="checkbox"><input type="checkbox" checked={value.terminal[key]}
                onChange={(event) => update({ ...value, terminal: { ...value.terminal, [key]: event.target.checked } })} />{name}</label>)}
          </div>
          </SettingSection>
          <SettingSection title="输入与快捷指令">
          <div className="settings-options">
            <label className="checkbox"><input type="checkbox" checked={value.wheelZoom}
              onChange={(event) => update({ ...value, wheelZoom: event.target.checked })} />{isMac ? "⌘" : "Ctrl"} + 滚轮缩放</label>
            <label className="checkbox"><input type="checkbox" checked={value.suggest}
              onChange={(event) => update({ ...value, suggest: event.target.checked })} />命令建议</label>
            {([["copyOnSelect", "选中后自动复制"],
              ["enhanced", "Bash 终端增强"], ["history", "使用会话历史提供建议"],
              ["ctrlV", "Ctrl+V 粘贴"], ["smartCopy", "选中时 Ctrl+C 复制"]] as const).map(([key, name]) =>
              <label key={key} className="checkbox"><input type="checkbox" checked={value.terminal[key]}
                onChange={(event) => update({ ...value, terminal: { ...value.terminal, [key]: event.target.checked } })} />{name}</label>)}
          </div>
          <div className="settings-field"><span>单击无参数快捷指令</span><SelectField label="单击无参数快捷指令" value={value.shortcutClick}
            change={(action) => update({ ...value, shortcutClick: action === "execute" ? "execute" : "paste" })}
            options={[{ value: "paste", label: "填入终端" }, { value: "execute", label: "直接执行" }]} /></div>
          <p className="muted">{isMac ? "⌘" : "Ctrl"} + 加号、减号或 0 可调整或重置终端字号。</p>
          {([["middleClick", "鼠标中键"], ["rightClick", "鼠标右键"]] as const).map(([key, name]) =>
            <div className="settings-field" key={key}><span>{name}</span><SelectField label={name} value={value.terminal[key]}
              change={(action) => update({ ...value, terminal: { ...value.terminal, [key]: action } })}
              options={[{ value: "none", label: "无操作" }, { value: "menu", label: "显示菜单" }, { value: "copy", label: "复制选区" }, { value: "paste", label: "粘贴" }]} /></div>)}
          </SettingSection>
          <SettingSection title="会话日志">
          <div className="settings-options">
          <label className="checkbox"><input type="checkbox" checked={value.terminal.logEnabled}
            onChange={(event) => update({ ...value, terminal: { ...value.terminal, logEnabled: event.target.checked } })} />记录终端日志</label>
          <label className="checkbox"><input type="checkbox" checked={value.terminal.plainLogs}
            onChange={(event) => update({ ...value, terminal: { ...value.terminal, plainLogs: event.target.checked } })} />记录为纯文本</label>
          </div>
          <DirectoryField label="终端日志目录" value={value.terminal.logDirectory} defaultPath={defaultLogDirectory}
            change={(logDirectory) => update({ ...value, terminal: { ...value.terminal, logDirectory } })} />
          {logPathError && <p className="inline-error" role="alert">{logPathError}</p>}
          <p className="muted">日志设置从新会话起生效。</p>
          </SettingSection>
        </>}
        {page === "sftp" && <>
          <SettingSection title="目录与文件">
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
          <DirectoryField label="默认本地目录" value={value.sftp.localPath}
            change={(localPath) => update({ ...value, sftp: { ...value.sftp, localPath } })} />
          <label className="settings-row">目录读取超时（秒）<input type="number" min={0} max={600} value={value.sftp.timeout}
            onChange={(event) => update({ ...value, sftp: { ...value.sftp, timeout: Math.min(600, Math.max(0, Math.floor(Number(event.target.value)))) } })} /></label>
          <p className="muted">超时设为 0 时持续等待目录读取。</p>
          </SettingSection>
          <SettingSection title="列表显示">
          {([["localColumns", "本地列表"], ["remoteColumns", "远端列表"]] as const).map(([key, name]) =>
            <fieldset className="settings-column-options" key={key}><legend>{name}</legend>
              {([["bytes", "大小"], ["modified", "修改时间"], ["type", "类型"]] as const).map(([column, label]) =>
                <label className="checkbox" key={column}><input type="checkbox" checked={value.sftp[key].includes(column)}
                  onChange={(event) => update({ ...value, sftp: { ...value.sftp, [key]: event.target.checked
                    ? [...value.sftp[key], column] : value.sftp[key].filter((item) => item !== column) } })} />{label}</label>)}
            </fieldset>)}
          </SettingSection>
        </>}
        {page === "keys" && <>
          {["基础", "窗口", "分屏", "标签"].map((group) => <SettingSection key={group} title={group}>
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
                  || ["Ctrl+,", "Meta+,"].includes(chord)
                  || (isMac ? /^Meta\+[1-9]$/ : /^Alt\+[1-9]$/).test(chord)
                  || (isMac ? ["Meta+=", "Shift+Meta+=", "Meta+-", "Meta+0"] : ["Ctrl+=", "Ctrl+-", "Ctrl+0"]).includes(chord)
                  || ["Ctrl+Shift+C", "Ctrl+Shift+V", "Meta+C", "Meta+V", "Ctrl+C"].includes(chord)
                  || (value.terminal.ctrlV && chord === "Ctrl+V")) {
                  setError("该按键已被使用");
                  return;
                }
                update({ ...value, hotkeys: { ...value.hotkeys, [key]: chord } });
                setCapture(undefined);
              }}>{capture === key ? "按下组合键" : <kbd>{shortcutLabel(value.hotkeys[key])}</kbd>}</button>
          </div>)}
            {group === "标签" && <div className="key-row"><span>切换到指定标签</span><kbd>{isMac ? "⌘" : "Alt"} + 1–9</kbd></div>}
          </SettingSection>)}
          <p className="muted">终端复制 / 粘贴 · Ctrl+Shift+C / Ctrl+Shift+V（macOS 使用 ⌘C / ⌘V）</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button type="button" className="pill" onClick={() => update({ ...value, hotkeys: defaults.hotkeys })}>恢复默认快捷键</button>
        </>}
        {page === "network" && <NetworkSettings value={value.networkProxy}
          save={(networkProxy) => update({ ...value, networkProxy })} />}
        {page === "sync" && <GitHubSync proxy={value.networkProxy} />}
        {page === "config" && <>
          <SettingSection title="软件更新">
          <div className="settings-field"><span>更新策略</span><SelectField label="更新策略" value={value.updatePolicy}
            change={(updatePolicy) => update({ ...value, updatePolicy: updatePolicy as Preferences["updatePolicy"] })}
            options={[{ value: "download", label: "自动检查并下载" }, { value: "notify", label: "仅自动检查" },
              { value: "off", label: "关闭自动检查" }]} /></div>
          </SettingSection>
          <SettingSection title="用户数据目录">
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
            <button type="button" className="pill" disabled={moving} onClick={() => void chooseFolder(true)}>恢复默认目录</button>
          </div>
          {copied && <p className="muted" role="status">路径已复制</p>}
          {error && <p className="inline-error" role="alert">{error}</p>}
          </SettingSection>
        </>}
        </div>
      </section>
    </div>
  </Modal>;
}

function NetworkSettings({ value, save }: { value: string; save: (proxy: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);

  async function apply(test: boolean) {
    setError("");
    setStatus("");
    try {
      const proxy = normalizeProxy(draft);
      if (test) {
        setTesting(true);
        await request("test_network_proxy", { proxy });
        setStatus("已连通 GitHub");
      } else {
        setDraft(proxy);
        save(proxy);
        setStatus("代理设置已应用");
      }
    } catch (failure) { setError(message(failure)); }
    finally { setTesting(false); }
  }

  return <SettingSection title="网络代理"><form className="sync-form" onSubmit={(event) => { event.preventDefault(); void apply(false); }}>
    <label>代理地址<input value={draft} onChange={(event) => { setDraft(event.target.value); setStatus(""); setError(""); }}
      placeholder="http://127.0.0.1:7890" autoComplete="off" spellCheck={false} disabled={testing} /></label>
    <p className="muted">支持 HTTP、HTTPS 和 SOCKS5。应用内的 GitHub 登录、同步和更新会使用这个代理。留空恢复默认连接。</p>
    <div className="sync-method">
      <button type="button" className="pill" disabled={testing} onClick={() => void apply(true)}>{testing ? "测试中…" : "测试连接"}</button>
      <button type="submit" className="pill primary" disabled={testing}>保存代理</button>
    </div>
    {status && <p className="muted" role="status">{status}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </form></SettingSection>;
}

function DirectoryField({ label, value, defaultPath, change }: {
  label: string; value: string; defaultPath?: string; change: (path: string) => void;
}) {
  const displayed = value || defaultPath || "";
  const inputId = useId();
  const [error, setError] = useState("");
  return <div className="settings-stack">
    <label htmlFor={inputId}>{label}</label>
    <div className="path-input">
      <input id={inputId} key={displayed} defaultValue={displayed} placeholder="可留空" onBlur={(event) => {
        const path = event.target.value.trim();
        if (path && !/^(?:[A-Za-z]:[\\\\/]|[\\\\]{2}|[~/]$|~[\\\\/]|\/)/.test(path)) {
          setError("请输入绝对路径或以 ~/ 开头的目录。");
          return;
        }
        setError("");
        const next = path === defaultPath ? "" : path;
        if (!next) event.target.value = defaultPath ?? "";
        if (next !== value) change(next);
      }} />
      <button type="button" className="pill" onClick={() => void request<string | null>("pick_local_path", { directory: true })
        .then((path) => { if (path) { setError(""); change(path); } }).catch((failure) => setError(message(failure)))}>浏览…</button>
      <button type="button" className="pill" disabled={!value} onClick={() => { setError(""); change(""); }}>{defaultPath ? "恢复默认" : "清空"}</button>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}
