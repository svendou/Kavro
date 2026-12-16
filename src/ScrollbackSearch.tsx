import { useState, useEffect } from "react";
import type { Terminal, IMarker } from "@xterm/xterm";
import { Modal } from "./ui";

export const buffers = new Map<string, { terminal: Terminal; name: string }>();
type Hit = { pane: string; name: string; row: number; marker: IMarker; text: string };

export function ScrollbackSearch({ select, close }: { select: (pane: string) => void; close: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setHits([]);
    setLoading(!!query);
    if (!query) return;
    let stopped = false;
    const markers: IMarker[] = [];
    const timer = setTimeout(async () => {
      const results: Hit[] = [];
      const needle = query.toLowerCase();
      for (const [pane,{ name, terminal }] of buffers) {
        const buffer = terminal.buffer.normal;
        let count = 0;
        for (let row = buffer.length - 1; row >= 0; row--) {
          if (row % 500 === 0) await new Promise(resolve => setTimeout(resolve, 0));
          if (stopped) return;
          if (buffers.get(pane)?.terminal !== terminal) break;
          let line = buffer.getLine(row);
          if (!line) continue;
          const parts = [line.translateToString(true)];
          while (line?.isWrapped && row > 0) {
            line = buffer.getLine(--row);
            if (line) parts.push(line.translateToString(false));
          }
          const text = parts.reverse().join("");
          if (!text.toLowerCase().includes(needle)) continue;
          const marker = terminal.registerMarker(row - buffer.baseY - buffer.cursorY);
          if (!marker) continue;
          markers.push(marker);
          results.push({ pane, row, marker, text, name });
          if (++count === 50) break;
        }
      }
      setHits(results);
      setLoading(false);
    }, 160);
    return () => { stopped = true; clearTimeout(timer); markers.forEach(m => m.dispose()); };
  }, [query]);
  return <Modal title="搜索全部终端" dismiss={close}>
    <div className="dialog-content">
      <input autoFocus type="search" aria-label="搜索全部终端" value={query} onChange={e => setQuery(e.target.value)} />
      <div role="status">{loading ? "搜索中…" : query && (hits.length ? hits.length + " 条结果 · 每个终端最多 50 条" : "没有匹配")}</div>
      <div style={{maxHeight:"50vh",overflow:"auto"}}>{hits.map(hit => <button className="mono" key={hit.pane + ":" + hit.row}
        style={{display:"block",textAlign:"left",width:"100%",overflowWrap:"anywhere",whiteSpace:"pre-wrap"}}
        onClick={() => {
          const terminal = buffers.get(hit.pane)?.terminal;
          if (!terminal) return close();
          const row = hit.marker.line;
          if (hit.marker.isDisposed || row < 0) {
            setHits(items => items.filter(item => !item.marker.isDisposed));
            return;
          }
          select(hit.pane);
          close();
          requestAnimationFrame(() => {
            terminal.scrollToLine(row);
            terminal.focus();
          });
        }}>{hit.name} · {hit.row + 1}　{hit.text}</button>)}</div>
    </div>
  </Modal>;
}
