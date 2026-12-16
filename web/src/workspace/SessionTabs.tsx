import { useEffect, useRef, useState } from "react";
import { type SessionInfo } from "../api/client";
import { useAppStore } from "../store";
import { useContextMenu } from "../ContextMenu";
import { Icon } from "../components/Icon";
import { HostTag } from "../tree/HostTags";

export function SessionTabs({ open }: { open: SessionInfo[] }) {
  const st = useAppStore(),
    menu = useContextMenu(),
    list = useRef<HTMLDivElement>(null);
  const dragging = useRef("");
  const [over, setOver] = useState("");
  useEffect(() => {
    const item = list.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    item?.parentElement?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [st.activeId, st.openIds]);
  function items(s: SessionInfo, i: number) {
    const same = (index: number) =>
      !!open[index] &&
      st.pinned.includes(s.id) === st.pinned.includes(open[index].id);
    return [
      {
        label: st.pinned.includes(s.id) ? "取消固定" : "固定标签",
        onClick: () => st.pinView(s.id),
      },
      {
        label: "向左移动",
        disabled: !same(i - 1),
        onClick: () => st.moveView(s.id, open[i - 1].id),
      },
      {
        label: "向右移动",
        disabled: !same(i + 1),
        onClick: () => st.moveView(s.id, open[i + 1].id),
      },
      {
        label: "关闭其他未固定标签",
        disabled: !open.some((x) => x.id !== s.id && !st.pinned.includes(x.id)),
        onClick: () => st.closeOthers(s.id),
      },
      {
        label: "恢复上次关闭的标签",
        disabled: !st.closedViews.length,
        onClick: st.reopen,
      },
      {
        label: "关闭此标签",
        disabled: st.pinned.includes(s.id),
        onClick: () => st.closeView(s.id),
      },
    ];
  }
  return (
    <div
      className="session-tabs"
      role="tablist"
      aria-label="打开的会话"
      ref={list}
      onWheel={(e) => {
        const el = e.currentTarget;
        if (
          el.scrollWidth > el.clientWidth &&
          Math.abs(e.deltaY) > Math.abs(e.deltaX)
        )
          el.scrollLeft += e.deltaY;
      }}
    >
      {menu.node}
      {open.map((s, i) => {
        const pinned = st.pinned.includes(s.id);
        const shortcut = i === open.length - 1 ? 9 : i < 8 ? i + 1 : null;
        return (
          <div
            key={s.id}
            draggable
            data-selected={s.id === st.activeId}
            data-drop={over === s.id}
            onDragStart={(e) => {
              dragging.current = s.id;
              e.dataTransfer.setData("application/x-sshx-tab", s.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (
                !dragging.current ||
                pinned !== st.pinned.includes(dragging.current)
              )
                return;
              e.preventDefault();
              setOver(s.id);
            }}
            onDragEnd={() => {
              dragging.current = "";
              setOver("");
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging.current) st.moveView(dragging.current, s.id);
              setOver("");
              dragging.current = "";
            }}
            onContextMenu={(e) => menu.show(e, items(s, i))}
            onAuxClick={(e) => {
              if (e.button === 1 && !pinned) st.closeView(s.id);
            }}
            className={`session-tab flex shrink-0 items-center gap-1 border px-2 py-1 ${s.id === st.activeId ? "" : "text-slate-400"}`}
          >
            <button
              role="tab"
              aria-label={s.label}
              aria-selected={s.id === st.activeId}
              className="flex max-w-52 items-center gap-2 px-1 py-1 text-sm"
              title={`${s.target}${shortcut ? " · Alt+" + shortcut : ""} · 右键管理标签`}
              onClick={() => st.setActive(s.id, true)}
            >
              <span
                className={`status-dot ${s.state === "active" ? "bg-emerald-400" : "bg-slate-500"}`}
              />
              <HostTag id={s.nodeId} compact />
              <span className="truncate">{s.label}</span>
            </button>
            <button
              className={`icon-button !h-7 !w-7 ${pinned ? "text-sky-300" : ""}`}
              onClick={() => (pinned ? st.pinView(s.id) : st.closeView(s.id))}
              aria-label={
                pinned
                  ? `取消固定 ${s.label}`
                  : `关闭视图 ${s.label}，保留 SSH 会话`
              }
              title={pinned ? "取消固定" : "关闭视图，保留 SSH 会话"}
            >
              <Icon name={pinned ? "pin" : "close"} size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
