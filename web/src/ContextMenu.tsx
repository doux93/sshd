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
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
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
    el.querySelector<HTMLElement>("button:enabled")?.focus({
      preventScroll: true,
    });
  }, [x, y]);

  // Close on outside click, scroll, or Escape.
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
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
          : e.key === "End"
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
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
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
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onClick();
            }}
            className={`flex w-full items-center px-3 py-1.5 text-left text-sm hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-transparent ${
              item.danger ? "text-red-400" : "text-slate-100"
            }`}
          >
            {item.label}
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
  } | null>(null);
  function show(e: ReactMouseEvent, items: ContextMenuItem[]) {
    e.preventDefault();
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    setMenu({
      x: keyboard ? box.left : e.clientX,
      y: keyboard ? box.bottom : e.clientY,
      items,
      focus: document.activeElement as HTMLElement | null,
    });
  }
  function close() {
    setMenu(null);
    menu?.focus?.focus({ preventScroll: true });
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
