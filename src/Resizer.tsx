import { useRef } from "react";

export function Resizer({ label, axis, value, min, max, onChange, reverse = false, relative = false, snap }: {
  label: string; axis: "x" | "y"; value: number; min: number; max: number;
  onChange: (value: number) => void; reverse?: boolean; relative?: boolean;
  snap?: { below: number; collapsed: boolean; collapse: (previous: number) => void };
}) {
  const drag = useRef<{ pointer: number; coordinate: number; initial: number; scale: number; changed: boolean } | null>(null);
  const direction = reverse ? -1 : 1;
  const update = (next: number) => onChange(Math.max(min, Math.min(max, Math.round(next))));
  return <div className={"resizer " + axis} tabIndex={0} role="separator" aria-label={label}
    aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-valuenow={snap?.collapsed ? 0 : value} aria-valuemin={snap ? 0 : min} aria-valuemax={max}
    onPointerDown={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const parent = event.currentTarget.parentElement?.getBoundingClientRect();
      const extent = axis === "x" ? parent?.width : parent?.height;
      const dockHeight = snap ? event.currentTarget.nextElementSibling?.getBoundingClientRect().height : undefined;
      drag.current = { pointer: event.pointerId, coordinate: axis === "x" ? event.clientX : event.clientY,
        initial: dockHeight ?? value, scale: relative && extent ? 100 / extent : 1, changed: false };
    }}
    onPointerMove={(event) => {
      const start = drag.current;
      if (!start || event.pointerId !== start.pointer) return;
      const delta = (axis === "x" ? event.clientX : event.clientY) - start.coordinate;
      if (Math.abs(delta) < 3 && !start.changed) return;
      start.changed = true;
      const next = start.initial + direction * start.scale * delta;
      if (!snap?.collapsed || next >= snap.below) update(next);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerUp={(event) => {
      const start = drag.current;
      if (start?.pointer !== event.pointerId) return;
      drag.current = null;
      const position = axis === "x" ? event.clientX : event.clientY;
      const next = start.initial + direction * start.scale * (position - start.coordinate);
      if (!start.changed) return;
      if (snap && next < snap.below) snap.collapse(start.initial);
      else update(next);
      const scope = relative ? event.currentTarget.closest(".pane-set") : null;
      requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("kavro-resize-end", { detail: scope })));
    }}
    onPointerCancel={() => { drag.current = null; }}
    onKeyDown={(event) => {
      const increase = axis === "x" ? "ArrowRight" : "ArrowDown";
      const decrease = axis === "x" ? "ArrowLeft" : "ArrowUp";
      if (![increase, decrease, "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (snap && event.key === "Home") snap.collapse(value);
      else if (snap?.collapsed && event.key === increase) return;
      else if (snap?.collapsed && event.key === decrease) update(value);
      else if (event.key === "Home" || event.key === "End") update(event.key === "Home" ? min : max);
      else update(value + direction * (event.key === increase ? (relative ? 5 : 12) : (relative ? -5 : -12)));
    }} />;
}
