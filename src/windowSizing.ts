import { useEffect, useRef, useState } from "react";
import type { Window } from "@tauri-apps/api/window";
import { message, request } from "./data";
import type { Preferences, WindowBounds } from "./preferences";
import { updateConfig } from "./settings";

function readBounds(key: string): WindowBounds | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null") as WindowBounds | null;
    if (!data || !Number.isInteger(data.width) || data.width < 1 || !Number.isInteger(data.height) || data.height < 1) return;
    const position = data.position;
    return { width: data.width, height: data.height,
      position: position && Number.isInteger(position.x) && Number.isInteger(position.y) ? position : undefined };
  } catch { return undefined; }
}

export function useWindowSizing(window: Window | undefined, preferences: Preferences, remember: () => void, notify: (text: string) => void) {
  const key = window?.label === "main" ? "kavro-window-bounds" : "kavro-ssh-window-bounds";
  const [bounds, setBounds] = useState(() => readBounds(key));
  const latest = useRef({ preferences, remember });
  latest.current = { preferences, remember };
  const recentBounds = useRef<WindowBounds>(undefined);
  const started = useRef(false);
  const operations = useRef(Promise.resolve());
  const resetVersion = useRef(0);
  const mutedUntil = useRef(0);
  const skipRememberRestore = useRef(false);
  const mode = preferences.windowMode;
  const preset = mode !== "fixed" ? "fit" : preferences.windowPreset === "custom"
    ? preferences.windowCustomSize.width + "x" + preferences.windowCustomSize.height : preferences.windowPreset;

  useEffect(() => {
    if (!window) return;
    if (mode === "remember" && skipRememberRestore.current) {
      skipRememberRestore.current = false;
      return;
    }
    let active = true;
    mutedUntil.current = Infinity;
    operations.current = operations.current.then(async () => {
      if (!active) return;
      try {
        const saved = mode === "remember" ? readBounds(key) : undefined;
        if (mode === "remember" && started.current && !saved) {
          const current = await request<WindowBounds | null>("window_bounds");
          if (active && current) {
            recentBounds.current = current;
            updateConfig({ [key]: current });
            setBounds(current);
          }
          return;
        }
        await request("apply_window_preset", { preset, bounds: saved ?? null, restoreLocal: !started.current && mode === "remember" });
        const current = await request<WindowBounds | null>("window_bounds");
        if (active) recentBounds.current = current ?? undefined;
      } catch (error) {
        if (active) notify(message(error));
      } finally {
        if (active) {
          if (!started.current) {
            let shown = false;
            const reveal = () => {
              if (shown) return;
              shown = true;
              void request("reveal_workspace").catch(error => notify(message(error)));
            };
            const fallback = setTimeout(reveal, 450);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              clearTimeout(fallback);
              reveal();
            }));
          }
          started.current = true;
          mutedUntil.current = performance.now() + 300;
        }
      }
    });
    return () => { active = false; };
  }, [window, key, mode, preset, notify]);

  useEffect(() => {
    if (!window) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    let resized = false;
    function schedule(resize: boolean) {
      if (performance.now() < mutedUntil.current) return;
      resized ||= resize;
      const ticket = ++revision;
      const version = resetVersion.current;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const resize = resized;
        resized = false;
        void request<WindowBounds | null>("window_bounds").then((frame) => {
          if (version !== resetVersion.current || !active || !frame || ticket !== revision || performance.now() < mutedUntil.current) return;
          const previous = recentBounds.current;
          recentBounds.current = frame;
          const preferences = latest.current.preferences;
          const sizeChanged = !previous || previous.width !== frame.width || previous.height !== frame.height;
          const moved = previous?.position && frame.position &&
            (previous.position.x !== frame.position.x || previous.position.y !== frame.position.y);
          const autoRemember = preferences.windowMode === "fit" && preferences.rememberOnResize && ((resize && sizeChanged) || moved);
          if (preferences.windowMode !== "remember" && !autoRemember) return;
          const saved = readBounds(key);
          if (saved?.width !== frame.width || saved.height !== frame.height
            || saved.position?.x !== frame.position?.x || saved.position?.y !== frame.position?.y) {
            updateConfig({ [key]: frame });
            setBounds(frame);
          }
          if (autoRemember) {
            skipRememberRestore.current = true;
            latest.current.remember();
          }
        }).catch(() => undefined);
      }, 120);
    }
    const listeners = [
      window.onResized(() => schedule(true)),
      window.onMoved(() => schedule(false)),
      window.onScaleChanged(() => {
        clearTimeout(timer);
        revision++;
        resized = false;
        if (started.current) {
          mutedUntil.current = 0;
          schedule(true);
        }
      }),
    ].map((registration) => registration.catch(() => undefined));
    const restore = () => setBounds(readBounds(key));
    const sync = (event: StorageEvent) => { if (event.key === key) restore(); };
    globalThis.addEventListener("storage", sync);
    globalThis.addEventListener("kavro-config-restored", restore);
    return () => {
      active = false;
      clearTimeout(timer);
      listeners.forEach((registration) => void registration.then((remove) => remove?.()));
      globalThis.removeEventListener("storage", sync);
      globalThis.removeEventListener("kavro-config-restored", restore);
    };
  }, [window, key]);

  return { bounds, resetBounds: () => {
    resetVersion.current++;
    mutedUntil.current = Math.max(mutedUntil.current, performance.now() + 300);
    if (window) void request("forget_frame").catch(error => notify(message(error)));
    updateConfig({}, [key]);
    setBounds(undefined);
  } };
}
