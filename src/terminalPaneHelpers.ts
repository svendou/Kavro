import { terminalBaseColor, terminalTheme, type Preferences } from "./preferences";

let bellAudio: AudioContext | undefined;
export function playBell() {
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

export function terminalRenderTheme(palette: Preferences["terminalPalette"], reduceTransparency: boolean) {
  const base = terminalBaseColor(palette);
  return { ...terminalTheme(palette), background: reduceTransparency ? base : base + "33" };
}

export const repeatableCommands = /^(?:pwd|ls(?: -[a-zA-Z]+)?|df(?: -h)?|free(?: -h)?|git (?:status|log --oneline)|docker (?:ps(?: -a)?|images))$/;
export const commonCommands = [
  "ls -la",
  "pwd",
  "df -h",
  "du -sh ",
  "free -h",
  "docker ps",
  "docker logs ",
  "git status",
  "git pull",
  "systemctl status ",
  "journalctl -u ",
];

// IDs are shared with StartupStage in the desktop backend.
export const sshStartupStages: Partial<Record<number, readonly [string, string]>> = {
  0: ["connecting", "正在连接 SSH 主机…"],
  1: ["handshake", "正在协商 SSH 连接…"],
  2: ["authenticating", "正在验证 SSH 凭据…"],
  3: ["reuse", "正在复用 SSH 连接…"],
  4: ["pty", "正在分配远端终端…"],
  5: ["shell", "正在启动远端 Shell…"],
  6: ["ptyReady", "正在准备远端 Shell…"],
};
