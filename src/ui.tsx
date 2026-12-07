import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X } from "lucide-react";

export function IconButton({ label, children, onClick, disabled, active }: {
  label: string; children: ReactNode; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
  return <button className={"icon" + (active ? " selected" : "")} type="button" title={label}
    aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>{children}</button>;
}

export function Modal({ title, children, dismiss, wide }: { title: string; children: ReactNode; dismiss: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>("[data-modal-focus]")?.focus();
  }, []);
  return <dialog ref={ref} className={wide ? "modal wide" : "modal"} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); dismiss(); }}>
    <header className="panel-header"><h2 id={titleId}>{title}</h2><IconButton label="关闭对话框" onClick={dismiss}><X size={17} /></IconButton></header>
    {children}
  </dialog>;
}

export function FolderIcon() {
  return <span className="folder-icon" aria-hidden="true" />;
}

export type MenuItem = { label: string; action: () => void; danger?: boolean; disabled?: boolean };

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
