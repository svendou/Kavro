import { useRef } from "react";

export function Resizer({ label, axis, value, min, max, onChange, reverse = false, relative = false }: {
  label: string; axis: "x" | "y"; value: number; min: number; max: number;
  onChange: (value: number) => void; reverse?: boolean; relative?: boolean;
}) {
  const drag = useRef<{ coordinate: number; initial: number; scale: number } | null>(null);
  const direction = reverse ? -1 : 1;
  const update = (next: number) => onChange(Math.max(min, Math.min(max, Math.round(next))));
  return <div className={"resizer " + axis} tabIndex={0} role="separator" aria-label={label}
    aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const parent = event.currentTarget.parentElement?.getBoundingClientRect();
      const extent = axis === "x" ? parent?.width : parent?.height;
      drag.current = { coordinate: axis === "x" ? event.clientX : event.clientY, initial: value,
        scale: relative && extent ? 100 / extent : 1 };
    }}
    onPointerMove={(event) => {
      const start = drag.current;
      if (start) update(start.initial + direction * start.scale * ((axis === "x" ? event.clientX : event.clientY) - start.coordinate));
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerUp={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onKeyDown={(event) => {
      const increase = axis === "x" ? "ArrowRight" : "ArrowDown";
      const decrease = axis === "x" ? "ArrowLeft" : "ArrowUp";
      if (![increase, decrease, "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home" || event.key === "End") update(event.key === "Home" ? min : max);
      else update(value + direction * (event.key === increase ? (relative ? 5 : 12) : (relative ? -5 : -12)));
    }} />;
}
