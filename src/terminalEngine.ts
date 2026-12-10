import { Terminal } from "@xterm/xterm";
import type { ITerminalOptions } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";

export type TerminalSearch = Pick<SearchAddon, "clearDecorations" | "findNext" | "findPrevious">;

export function createXtermEngine(options: ITerminalOptions, openLink: (uri: string) => void) {
  const terminal = new Terminal(options);
  const fit = new FitAddon();
  const search = new SearchAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(search);
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = "11";
  terminal.loadAddon(new WebLinksAddon((event, uri) => {
    event.preventDefault();
    if (/^https?:\/\//i.test(uri)) openLink(uri);
  }));
  return { terminal, fit, search };
}

// The xterm 5.5 public onData event mixes user input and protocol replies.
// Its core signals user input synchronously before the corresponding data event.
export function onXtermUserInput(terminal: Terminal, listener: () => void) {
  type InputOrigin = { onUserInput?: (handler: () => void) => { dispose: () => void } };
  const { _core } = terminal as unknown as { _core?: { coreService?: InputOrigin } };
  return _core?.coreService?.onUserInput?.(listener);
}

export function enableXtermGpu(terminal: Terminal, isActive: () => boolean, refit: () => void) {
  let addon: WebglAddon | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let recoveredAt = -Infinity;

  function enableRenderer() {
    if (addon || !isActive()) return;
    const next = new WebglAddon();
    try {
      terminal.loadAddon(next);
      addon = next;
      next.onContextLoss(() => {
        next.dispose();
        addon = undefined;
        refit();
        const now = performance.now();
        if (now - recoveredAt < 5000) return;
        recoveredAt = now;
        retry = setTimeout(enableRenderer, 250);
      });
    } catch {
      next.dispose();
    }
    refit();
  }

  enableRenderer();
  window.addEventListener("focus", enableRenderer);
  return () => {
    clearTimeout(retry);
    window.removeEventListener("focus", enableRenderer);
    if (isActive()) {
      addon?.dispose();
      refit();
    }
  };
}
