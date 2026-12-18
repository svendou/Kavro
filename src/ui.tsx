import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEventHandler, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Folder, MoreHorizontal, X } from "lucide-react";
import type { FolderPlacement, MoveFolder, folderTree } from "./folders";

export function IconButton({ label, caption, children, onClick, onContextMenu, disabled, active }: {
  label: string; caption?: string; children: ReactNode; onClick: () => void; onContextMenu?: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; active?: boolean;
}) {
  return <button className={"icon" + (active ? " selected" : "")} type="button" title={label}
    aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick} onContextMenu={onContextMenu}>
    {children}{caption && <span className="icon-caption" aria-hidden="true">{caption}</span>}
  </button>;
}

function finishDialogEntrance(dialog: HTMLDialogElement | null) {
  for (const animation of dialog?.getAnimations?.() ?? []) {
    if ("animationName" in animation && animation.animationName === "dialog-enter") animation.finish();
  }
}

export function Modal({ title, children, dismiss, wide, size, dismissOnBackdrop, movable }: {
  title: string; children: ReactNode; dismiss: () => void; wide?: boolean; size?: "medium" | "editor"; dismissOnBackdrop?: boolean; movable?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement?.getBoundingClientRect();
    dialog?.showModal();
    if (dialog && opener?.width && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const bounds = dialog.getBoundingClientRect();
      const originX = Math.max(0, Math.min(bounds.width, opener.left + opener.width / 2 - bounds.left));
      const originY = Math.max(0, Math.min(bounds.height, opener.top + opener.height / 2 - bounds.top));
      dialog.style.transformOrigin = originX + "px " + originY + "px";
    }
    dialog?.classList.add("modal-enter");
    Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-modal-focus]") ?? [])
      .find((element) => element.getClientRects().length > 0)?.focus();
  }, []);
  const onBackdrop = useRef(false);
  const drag = useRef<{ pointerId: number; x: number; y: number }>(undefined);
  function moveDialog(left: number, top: number) {
    const dialog = ref.current;
    if (!dialog) return;
    const { width, height } = dialog.getBoundingClientRect();
    dialog.style.left = Math.max(0, Math.min(left, window.innerWidth - width)) + "px";
    dialog.style.top = Math.max(0, Math.min(top, window.innerHeight - height)) + "px";
    dialog.classList.add("modal-positioned");
  }
  useEffect(() => {
    if (!movable) return;
    function keepInViewport() {
      const dialog = ref.current;
      if (!dialog?.classList.contains("modal-positioned")) return;
      const { left, top } = dialog.getBoundingClientRect();
      moveDialog(left, top);
    }
    window.addEventListener("resize", keepInViewport);
    return () => window.removeEventListener("resize", keepInViewport);
  }, [movable]);
  return <dialog ref={ref} className={`modal ${wide ? "wide" : size ?? ""}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); dismiss(); }}
    onPointerDownCapture={() => finishDialogEntrance(ref.current)}
    onPointerDown={(event) => { onBackdrop.current = event.target === event.currentTarget; }}
    onClick={(event) => {
      if (dismissOnBackdrop && onBackdrop.current && event.target === event.currentTarget) dismiss();
      onBackdrop.current = false;
    }}>
    <header className={"panel-header" + (movable ? " modal-drag-handle" : "")}
      onPointerDown={movable ? (event) => {
        if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest("button")) return;
        const bounds = ref.current?.getBoundingClientRect();
        if (!bounds) return;
        drag.current = { pointerId: event.pointerId, x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        event.currentTarget.setPointerCapture(event.pointerId);
      } : undefined}
      onPointerMove={movable ? (event) => {
        const pointer = drag.current;
        if (pointer?.pointerId === event.pointerId) moveDialog(event.clientX - pointer.x, event.clientY - pointer.y);
      } : undefined}
      onLostPointerCapture={movable ? () => { drag.current = undefined; } : undefined}>
      <h2 id={titleId}>{title}</h2><IconButton label="关闭对话框" onClick={dismiss}><X size={17} /></IconButton>
    </header>
    {children}
  </dialog>;
}

type DropRule = {
  type: string;
  move: (id: string, placement: FolderPlacement) => void;
  placement?: (id: string, fraction: number) => FolderPlacement | undefined;
};
const dropHandlers = new WeakMap<HTMLElement, Record<string, DropRule>>();

export function folderDrop(type: string, action: ((id: string) => void) | Omit<DropRule, "type">, alternate?: DropRule) {
  const rule = typeof action === "function" ? { type, move: action } : { type, ...action };
  return {
    "data-kavro-drop": alternate ? type + " " + alternate.type : type,
    ref: (element: HTMLElement | null) => {
      if (element) dropHandlers.set(element, alternate ? { [type]: rule, [alternate.type]: alternate } : { [type]: rule });
    },
  };
}

export type InsertSide = Exclude<FolderPlacement, "inside">;

export function rowInsertion(type: string, target: string, move: (source: string, side: InsertSide) => void) {
  return folderDrop(type, {
    placement: (source, fraction) => source === target ? undefined : fraction < 0.5 ? "before" : "after",
    move: (source, placement) => {
      if (placement !== "inside") move(source, placement);
    },
  });
}

export function folderPlacement(type: string, tree: ReturnType<typeof folderTree>, target: string | undefined, move: MoveFolder, insideOnly = false): DropRule {
  return {
    type,
    placement(source, fraction) {
      const position = insideOnly ? "inside" : fraction < 0.27 ? "before" : fraction > 0.73 ? "after" : "inside";
      return tree.destinationFor(source, target, position) ? position : undefined;
    },
    move: (source, position) => move(source, target, position),
  };
}

export function moveByPointer(type: string, id: string) {
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      const origin = event.target;
      if (event.button !== 0 || !event.isPrimary || !(origin instanceof Element) || !event.currentTarget.contains(origin)) return;
      const { pointerId, clientX, clientY } = event;
      let dragging = false;
      let target: ReturnType<typeof hit>;
      function hit(pointer: PointerEvent) {
        const element = document.elementFromPoint(pointer.clientX, pointer.clientY)
          ?.closest<HTMLElement>('[data-kavro-drop~="' + type + '"]');
        const rule = element ? dropHandlers.get(element)?.[type] : undefined;
        if (!element || !rule) return;
        const bounds = element.getBoundingClientRect();
        const placement = rule.placement ? rule.placement(id, (pointer.clientY - bounds.top) / bounds.height) : "inside";
        if (placement) return { element, rule, placement };
      }
      function clearMarker() {
        if (!target) return;
        target.element.classList.remove("drop-target");
        delete target.element.dataset.dropPlacement;
      }
      function track(pointer: PointerEvent) {
        if (pointer.pointerId !== pointerId) return;
        if (!dragging) {
          if (Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 6) return;
          dragging = true;
          document.body.classList.add("moving-item");
        }
        pointer.preventDefault();
        const next = hit(pointer);
        if (next?.element === target?.element && next?.placement === target?.placement) return;
        clearMarker();
        target = next;
        if (target?.placement === "inside") target.element.classList.add("drop-target");
        else if (target) target.element.dataset.dropPlacement = target.placement;
      }
      function clear() {
        document.removeEventListener("pointermove", track, true);
        document.removeEventListener("pointerup", drop, true);
        document.removeEventListener("pointercancel", cancel, true);
        window.removeEventListener("blur", clear);
        clearMarker();
        document.body.classList.remove("moving-item");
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
        destination?.rule.move(id, destination.placement);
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

const selectViewportGutter = 6;

type SelectOption<Choice extends string> = { value: Choice; label: string; group?: string; title?: string; depth?: number };

export function SelectField<Choice extends string>({ label, options, value, change, modalFocus, disabled, selectedLabel, fitOptions, variant }: {
  label: string; options: SelectOption<Choice>[]; value: Choice; change: (value: Choice) => void;
  modalFocus?: boolean; disabled?: boolean; selectedLabel?: string; fitOptions?: boolean; variant?: "connected-host";
}) {
  const connectedHost = variant === "connected-host";
  const [popup, setPopup] = useState<{ host: HTMLElement; left: number; width: number; top?: number; bottom?: number; maxHeight: number }>();
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typing = useRef({ text: "", time: 0 });
  const listId = useId();
  const selected = options.findIndex((option) => option.value === value);
  const groups = new Map<string | undefined, { option: SelectOption<Choice>; index: number }[]>();
  options.forEach((option, index) => {
    const group = groups.get(option.group) ?? [];
    group.push({ option, index });
    groups.set(option.group, group);
  });

  useEffect(() => {
    if (!popup) return;
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !list.current?.contains(target)) setPopup(undefined);
    }
    function scroll(event: Event) {
      // The options have their own scrollbar.
      if (!(event.target instanceof Node) || !list.current?.contains(event.target)) setPopup(undefined);
    }
    const dismiss = () => setPopup(undefined);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [popup]);
  useLayoutEffect(() => {
    const box = list.current;
    const item = document.getElementById(listId + "-" + active);
    if (!popup || !box || !item) return;
    const area = box.getBoundingClientRect();
    const rightLimit = window.innerWidth - area.width - selectViewportGutter;
    box.style.left = Math.max(selectViewportGutter, Math.min(popup.left, rightLimit)) + "px";
    const row = item.getBoundingClientRect();
    if (row.top < area.top + 4) box.scrollTop += row.top - area.top - 4;
    else if (row.bottom > area.bottom - 4) box.scrollTop += row.bottom - area.bottom + 4;
  }, [popup, active, listId]);

  function openList(index: number) {
    const button = trigger.current;
    if (!button || !options.length) return;
    const dialog = button.closest("dialog");
    finishDialogEntrance(dialog);
    const rect = button.getBoundingClientRect();
    const gap = connectedHost ? 6 : 4;
    const roomAbove = rect.top - gap - selectViewportGutter;
    const roomBelow = window.innerHeight - rect.bottom - gap - selectViewportGutter;
    const desiredHeight = Math.min(280, options.length * 32 + (groups.size - Number(groups.has(undefined))) * 25 + 14);
    const above = roomBelow < desiredHeight && roomAbove > roomBelow;
    const width = Math.min(Math.max(rect.width, 140), window.innerWidth - selectViewportGutter * 2);
    typing.current = { text: "", time: 0 };
    setActive(index);
    setPopup({
      host: dialog ?? document.body, width,
      left: rect.left,
      ...(above ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
      maxHeight: Math.min(280, Math.max(above ? roomAbove : roomBelow, 0)),
    });
  }

  function choose(index: number) {
    const option = options[index];
    if (option && option.value !== value) change(option.value);
    setPopup(undefined);
  }

  function handleKey(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!options.length || event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === "Tab") {
      setPopup(undefined);
      return;
    }
    if (key === "Escape" && popup) {
      event.preventDefault();
      event.stopPropagation();
      setPopup(undefined);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
      event.preventDefault();
      const edge = key === "Home" ? 0 : key === "End" ? options.length - 1 : undefined;
      const direction = key === "ArrowDown" ? 1 : -1;
      if (popup) setActive((index) => edge ?? (index + direction + options.length) % options.length);
      else openList(edge ?? (selected < 0 ? (direction > 0 ? 0 : options.length - 1) : selected));
      return;
    }
    if (popup && (key === "Enter" || key === " ")) {
      event.preventDefault();
      choose(active);
      return;
    }
    if (key.length !== 1 || key === " " || event.ctrlKey || event.metaKey || event.altKey) return;
    const now = Date.now();
    const character = key.toLocaleLowerCase();
    const previous = now - typing.current.time < 600 ? typing.current.text : "";
    const prefix = previous === character ? character : previous + character;
    const current = popup ? active : selected;
    const ordered = [...options.keys()].map((_, offset) => (Math.max(-1, current) + 1 + offset) % options.length);
    const match = (query: string) => ordered.find((index) => options[index].label.toLocaleLowerCase().startsWith(query));
    const next = match(prefix) ?? match(character);
    event.preventDefault();
    if (next === undefined) return;
    if (popup) setActive(next);
    else openList(next);
    typing.current = { text: match(prefix) === undefined ? character : prefix, time: now };
  }

  function renderOption({ option, index }: { option: SelectOption<Choice>; index: number }) {
    return <div key={option.value} id={listId + "-" + index} role="option" aria-selected={option.value === value}
      className={active === index ? "pointed" : undefined} title={option.title ?? (fitOptions ? option.label : undefined)}
      style={option.depth ? { paddingInlineStart: 7 + 12 * Math.min(option.depth, 5) } : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => choose(index)}>
      {connectedHost && <i className="status-dot connected" aria-hidden="true" />}
      <span>{option.label}</span>{(connectedHost || fitOptions || option.value === value) && <Check size={14} aria-hidden="true" />}
    </div>;
  }
  return <div className="select-field">
    <button ref={trigger} type="button" className="select-trigger" role="combobox" aria-label={label}
      aria-haspopup="listbox" aria-expanded={Boolean(popup)} aria-controls={popup ? listId : undefined}
      aria-activedescendant={popup && options[active] ? listId + "-" + active : undefined}
      title={options[selected]?.title} data-modal-focus={modalFocus || undefined} disabled={disabled || !options.length}
      onClick={() => popup ? setPopup(undefined) : openList(Math.max(0, selected))}
      onKeyDown={handleKey}>
      {connectedHost && <i className="status-dot connected" aria-hidden="true" />}
      <span>{selectedLabel ?? options[selected]?.label ?? "请选择"}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {popup && createPortal(<div className={"select-options" + (fitOptions ? " fit-options" : "") + (connectedHost ? " host-options" : "")} ref={list} id={listId} role="listbox" aria-label={label}
      style={{ left: popup.left, width: fitOptions ? undefined : popup.width,
        maxWidth: fitOptions ? window.innerWidth - selectViewportGutter * 2 : undefined,
        top: popup.top, bottom: popup.bottom, maxHeight: popup.maxHeight }}>
      {[...groups.entries()].map(([group, rows]) => group ? <div role="group" aria-label={group} key={group}>
        <div className="select-group-label" aria-hidden="true">{group}</div>{rows.map(renderOption)}
      </div> : rows.map(renderOption))}
    </div>, popup.host)}
  </div>;
}

export function useSlidingIndicator(
  group: { current: HTMLElement | null },
  selected: string | boolean,
) {
  useLayoutEffect(() => {
    const element = group.current;
    const item = element?.querySelector<HTMLElement>("button.selected");
    if (!element || !item) return;
    function update() {
      if (!element || !item) return;
      element.style.setProperty("--slide-x", item.offsetLeft + "px");
      element.style.setProperty("--slide-y", item.offsetTop + "px");
      element.style.setProperty("--slide-width", item.offsetWidth + "px");
      element.style.setProperty("--slide-height", item.offsetHeight + "px");
      element.setAttribute("data-indicator", "");
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(item);
    return () => observer.disconnect();
  }, [group, selected]);
}

export function RowSkeleton({ label }: { label: string }) {
  return <div className="row-skeleton" role="status" aria-label={label}>
    {Array.from({ length: 4 }, (_, index) => <span key={index} aria-hidden="true" />)}
  </div>;
}

export function FolderIcon() {
  return <Folder className="folder-icon" size={16} aria-hidden="true" />;
}

export type MenuItem = { icon?: ReactNode; id?: string; label: string; selected?: boolean; shortcut?: string; separated?: boolean; action: () => void; danger?: boolean; disabled?: boolean };

export function menuKeyPosition(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const { left, bottom } = event.currentTarget.getBoundingClientRect();
  return { x: left, y: bottom, opener: event.currentTarget };
}

export function ActionMenu({ label, items, disabled, context, contextOnly, restoreFocus, onDismiss, triggerIcon }: {
  label: string; items: MenuItem[]; disabled?: boolean; context?: { x: number; y: number };
  contextOnly?: boolean; restoreFocus?: () => void; onDismiss?: () => void; triggerIcon?: ReactNode;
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
    onDismiss?.();
    if (focus) {
      if (restoreFocus) restoreFocus();
      else trigger.current?.focus();
    }
  }
  useEffect(() => {
    if (at) menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [at]);
  useEffect(() => {
    if (!at) return;
    function dismiss() {
      setAt(undefined);
      onDismiss?.();
    }
    function outside(event: globalThis.PointerEvent) {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) dismiss();
    }
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    function scroll(event: Event) {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) dismiss();
    }
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [at, onDismiss]);
  const x = at ? Math.max(6, Math.min(at.x, window.innerWidth - 176)) : 0;
  const y = at ? Math.max(6, Math.min(at.y, window.innerHeight - items.length * 31 - 17)) : 0;
  return <>
    {!contextOnly && <button ref={trigger} type="button" className="icon menu-trigger" aria-label={label} title={label}
      aria-haspopup="menu" aria-expanded={Boolean(at)} aria-controls={at ? menuId : undefined} disabled={disabled}
      onClick={() => {
        const rect = trigger.current?.getBoundingClientRect();
        if (at) close();
        else if (rect) setAt({ x: rect.right - 168, y: rect.bottom + 3 });
      }}>{triggerIcon ?? <MoreHorizontal size={17} />}</button>}
    {at && createPortal(<div ref={menu} id={menuId} role="menu" aria-label={label} className="action-menu" style={{ transform: "translate3d(" + x + "px, " + y + "px, 0)" }}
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
      {items.map((item) => <button key={item.id ?? item.label} type="button" role={item.selected === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={item.selected} className={item.danger ? "danger" : undefined} data-separated={item.separated || undefined}
        disabled={item.disabled} onClick={() => { close(true); item.action(); }}>{item.icon}<span>{item.label}</span>
        {item.shortcut && <kbd className="mono">{item.shortcut}</kbd>}{item.selected && <Check size={14} aria-hidden="true" />}</button>)}
    </div>, document.body)}
  </>;
}
