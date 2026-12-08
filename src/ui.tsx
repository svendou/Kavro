import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEventHandler, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, MoreHorizontal, X } from "lucide-react";

export function IconButton({ label, children, onClick, onContextMenu, disabled, active, variant }: {
  label: string; children: ReactNode; onClick: () => void; onContextMenu?: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; active?: boolean; variant?: "sidebar";
}) {
  return <button className={"icon" + (variant === "sidebar" ? " sidebar-toggle" : "") + (active ? " selected" : "")} type="button" title={label}
    aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick} onContextMenu={onContextMenu}>{children}</button>;
}

export function Modal({ title, children, dismiss, wide, size, dismissOnBackdrop }: {
  title: string; children: ReactNode; dismiss: () => void; wide?: boolean; size?: "medium" | "editor"; dismissOnBackdrop?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
    Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-modal-focus]") ?? [])
      .find((element) => element.getClientRects().length > 0)?.focus();
  }, []);
  const onBackdrop = useRef(false);
  return <dialog ref={ref} className={`modal ${wide ? "wide" : size ?? ""}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); dismiss(); }}
    onPointerDown={(event) => { onBackdrop.current = event.target === event.currentTarget; }}
    onClick={(event) => {
      if (dismissOnBackdrop && onBackdrop.current && event.target === event.currentTarget) dismiss();
      onBackdrop.current = false;
    }}>
    <header className="panel-header"><h2 id={titleId}>{title}</h2><IconButton label="关闭对话框" onClick={dismiss}><X size={17} /></IconButton></header>
    {children}
  </dialog>;
}

const dropHandlers = new WeakMap<HTMLElement, (id: string) => void>();

export function folderDrop(type: string, move: (id: string) => void) {
  return {
    "data-kavro-drop": type,
    ref: (element: HTMLElement | null) => {
      if (element) dropHandlers.set(element, move);
    },
  };
}

export function moveByPointer(type: string, id: string, change?: (dragging: boolean) => void) {
  return {
    onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
      if (event.button !== 0 || !event.isPrimary) return;
      const { pointerId, clientX, clientY } = event;
      let dragging = false;
      let target: HTMLElement | null = null;
      function hit(pointer: PointerEvent) {
        return document.elementFromPoint(pointer.clientX, pointer.clientY)
          ?.closest<HTMLElement>('[data-kavro-drop="' + type + '"]') ?? null;
      }
      function track(pointer: PointerEvent) {
        if (pointer.pointerId !== pointerId) return;
        if (!dragging) {
          if (Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 6) return;
          dragging = true;
          document.body.classList.add("moving-item");
          change?.(true);
        }
        pointer.preventDefault();
        const next = hit(pointer);
        if (next === target) return;
        target?.classList.remove("drop-target");
        target = next;
        target?.classList.add("drop-target");
      }
      function clear() {
        document.removeEventListener("pointermove", track, true);
        document.removeEventListener("pointerup", drop, true);
        document.removeEventListener("pointercancel", cancel, true);
        window.removeEventListener("blur", clear);
        target?.classList.remove("drop-target");
        document.body.classList.remove("moving-item");
        if (dragging) change?.(false);
      }
      function cancel(pointer: PointerEvent) {
        if (pointer.pointerId === pointerId) clear();
      }
      function drop(pointer: PointerEvent) {
        if (pointer.pointerId !== pointerId) return;
        const destination = dragging ? hit(pointer) : null;
        if (dragging) {
          pointer.preventDefault();
          const suppress = (click: MouseEvent) => {
            click.preventDefault();
            click.stopImmediatePropagation();
          };
          window.addEventListener("click", suppress, { once: true, capture: true });
          setTimeout(() => window.removeEventListener("click", suppress, true), 0);
        }
        clear();
        if (destination) dropHandlers.get(destination)?.(id);
      }
      document.addEventListener("pointermove", track, { capture: true, passive: false });
      document.addEventListener("pointerup", drop, true);
      document.addEventListener("pointercancel", cancel, true);
      window.addEventListener("blur", clear);
    },
  };
}

export function EmptyCard({ icon, title, text, children }: {
  icon: ReactNode; title: string; text?: string; children?: ReactNode;
}) {
  return <div className="empty-card">
    <span className="empty-badge" aria-hidden="true">{icon}</span>
    <strong>{title}</strong>
    {text && <p>{text}</p>}
    {children && <div className="empty-actions">{children}</div>}
  </div>;
}

// Docker mark from Simple Icons (CC0).
export function DockerIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 00-.75.748 11.376 11.376 0 00.692 4.062c.545 1.428 1.355 2.48 2.41 3.124 1.18.723 3.1 1.137 5.275 1.137.983.003 1.963-.086 2.93-.266a12.248 12.248 0 003.823-1.389c.98-.567 1.86-1.288 2.61-2.136 1.252-1.418 1.998-2.997 2.553-4.4h.221c1.372 0 2.215-.549 2.68-1.009.309-.293.55-.65.707-1.046l.098-.288Z" /></svg>;
}

export function SelectField({ label, options, value, change }: {
  label: string; options: { value: string; label: string }[]; value: string; change: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.findIndex((option) => option.value === value);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  function choose(index: number) {
    const option = options[index];
    if (option) change(option.value);
    setOpen(false);
  }
  return <div className="select-field" ref={root} onBlur={(event) => {
    if (!root.current?.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" className="select-trigger" role="combobox" aria-label={label} aria-haspopup="listbox"
      aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open ? listId + "-" + active : undefined}
      onClick={() => { setActive(Math.max(0, selected)); setOpen(!open); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!open) { setActive(Math.max(0, selected)); setOpen(true); }
          else setActive((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
        } else if (open && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          choose(active);
        }
      }}><span>{options[selected]?.label ?? options[0]?.label}</span><ChevronDown size={14} /></button>
    {open && <div className="select-options" id={listId} role="listbox" aria-label={label}>
      {options.map((option, index) => <div key={option.value} id={listId + "-" + index} role="option"
        aria-selected={option.value === value} className={active === index ? "pointed" : undefined}
        onPointerMove={() => setActive(index)} onPointerDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
        <span>{option.label}</span>{option.value === value && <Check size={13} />}
      </div>)}
    </div>}
  </div>;
}

export function FolderIcon() {
  return <span className="folder-icon" aria-hidden="true" />;
}

export type MenuItem = { label: string; action: () => void; danger?: boolean; disabled?: boolean };

export function menuKeyPosition(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const { left, bottom } = event.currentTarget.getBoundingClientRect();
  return { x: left, y: bottom, opener: event.currentTarget };
}

export function ActionMenu({ label, items, disabled, context, contextOnly, restoreFocus }: {
  label: string; items: MenuItem[]; disabled?: boolean; context?: { x: number; y: number };
  contextOnly?: boolean; restoreFocus?: () => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (context && !disabled) setAt(context);
    else if (contextOnly) setAt(undefined);
  }, [context, disabled, contextOnly]);
  function close(focus = false) {
    setAt(undefined);
    if (focus) {
      if (restoreFocus) restoreFocus();
      else trigger.current?.focus();
    }
  }
  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    function outside(event: globalThis.PointerEvent) {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setAt(undefined);
    }
    const dismiss = () => setAt(undefined);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [at]);
  const x = at ? Math.max(6, Math.min(at.x, window.innerWidth - 176)) : 0;
  const y = at ? Math.max(6, Math.min(at.y, window.innerHeight - items.length * 31 - 17)) : 0;
  return <>
    {!contextOnly && <button ref={trigger} type="button" className="icon menu-trigger" aria-label={label} title={label}
      aria-haspopup="menu" aria-expanded={Boolean(at)} aria-controls={at ? menuId : undefined} disabled={disabled}
      onClick={() => {
        const rect = trigger.current?.getBoundingClientRect();
        if (at) close();
        else if (rect) setAt({ x: rect.right - 168, y: rect.bottom + 3 });
      }}><MoreHorizontal size={17} /></button>}
    {at && createPortal(<div ref={menu} id={menuId} role="menu" aria-label={label} className="action-menu" style={{ left: x, top: y }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") {
          if (event.key === "Escape") event.preventDefault();
          close(true);
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const options = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        options[(index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]?.focus();
      }}>
      {items.map((item) => <button key={item.label} type="button" role="menuitem" className={item.danger ? "danger" : undefined}
        disabled={item.disabled} onClick={() => { close(true); item.action(); }}>{item.label}</button>)}
    </div>, document.body)}
  </>;
}
