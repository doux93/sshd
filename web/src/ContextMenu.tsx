import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  label: string;
  hint?: string;
  matchesShortcut?: (e: KeyboardEvent) => boolean;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: (restoreFocus?: boolean) => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  // Reposition if the menu would overflow the viewport.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    let nx = x,
      ny = y;
    if (nx + rect.width + pad > window.innerWidth)
      nx = window.innerWidth - rect.width - pad;
    if (ny + rect.height + pad > window.innerHeight)
      ny = window.innerHeight - rect.height - pad;
    if (nx < pad) nx = pad;
    if (ny < pad) ny = pad;
    setPos({ x: nx, y: ny });
    // Don't silently make Paste the default when Copy is unavailable.
    const first = el.querySelector("button");
    (first && !first.disabled ? first : el).focus({ preventScroll: true });
  }, [x, y]);

  // Close on outside click, scroll, or Escape.
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      const action = items.find((item) => item.matchesShortcut?.(e));
      if (action) {
        e.preventDefault();
        e.stopPropagation();
        if (!action.disabled && !e.repeat) {
          onClose();
          action.onClick();
        }
        return;
      }
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const list = Array.from(
        ref.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ??
          [],
      );
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      list[
        e.key === "Home"
          ? 0
          : e.key === "End" || (i === -1 && e.key === "ArrowUp")
            ? list.length - 1
            : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length
      ]?.focus();
    };
    const hide = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("scroll", hide, true);
    const resize = () => onClose();
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", resize);
    };
  }, [onClose, items]);

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      onBlur={(e) => {
        // Switching panes with a shortcut moves focus without a pointerdown.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          onClose(false);
      }}
      style={{ position: "fixed", left: pos.x, top: pos.y, zIndex: 70 }}
      className="work-menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) =>
        item.separator ? (
          <div key={i} className="my-1 h-px bg-slate-700" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={item.disabled}
            aria-description={item.hint}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onClick();
            }}
            className={`flex w-full items-center px-3 py-1.5 text-left text-sm hover:bg-slate-700 disabled:hover:bg-transparent ${
              item.danger ? "text-red-400" : "text-slate-100"
            } ${item.hint ? "disabled:opacity-100!" : "disabled:opacity-40"}`}
          >
            {item.hint && item.disabled ? (
              <span className="opacity-50">{item.label}</span>
            ) : (
              item.label
            )}
            {item.hint && (
              <span
                aria-hidden="true"
                className="ml-auto pl-5 text-xs opacity-75"
              >
                {item.hint}
              </span>
            )}
          </button>
        ),
      )}
    </div>
  );
}

export function useContextMenu() {
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
    focus: HTMLElement | null;
    onDismiss?: () => void;
  } | null>(null);
  const closing = useRef(false);
  function show(
    e: ReactMouseEvent,
    items: ContextMenuItem[],
    onDismiss?: () => void,
  ) {
    e.preventDefault();
    e.stopPropagation();
    closing.current = false;
    const box = e.currentTarget.getBoundingClientRect();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    setMenu({
      x: keyboard ? box.left : e.clientX,
      y: keyboard ? box.bottom : e.clientY,
      items,
      onDismiss,
      focus: document.activeElement as HTMLElement | null,
    });
  }
  function close(restoreFocus = true) {
    // Restoring focus can synchronously fire the menu's own blur handler.
    if (closing.current) return;
    closing.current = true;
    setMenu(null);
    menu?.onDismiss?.();
    if (restoreFocus) menu?.focus?.focus({ preventScroll: true });
  }
  return {
    show,
    node: menu
      ? createPortal(<ContextMenu {...menu} onClose={close} />, document.body)
      : null,
  };
}

interface ContextMenuPropsExternal extends ContextMenuProps {}
export function ContextMenuHost({
  menu,
  children,
}: {
  menu: ContextMenuPropsExternal | null;
  children: ReactNode;
}) {
  return (
    <>
      {children}
      {menu && <ContextMenu {...menu} />}
    </>
  );
}
