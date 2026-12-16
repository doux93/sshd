import { useState } from "react";
import { api, type NodeInfo } from "../api/client";
import { useAppStore } from "../store";
import { Icon } from "../components/Icon";
import { useContextMenu } from "../ContextMenu";
import { HostTag, HostManager, useHostTags } from "./HostTags";
export function ConnectionTree() {
  const tags = useHostTags(),
    menu = useContextMenu();
  const [organize, setOrganize] = useState<NodeInfo | null | false>(false);
  const st = useAppStore(),
    [query, setQuery] = useState(""),
    [mode, setMode] = useState<"all" | "favorites" | "recent">("all"),
    [expanded, setExpanded] = useState<Set<string>>(new Set());
  const hosts = st.nodes.filter((n) => n.kind === "connection"),
    q = query.trim().toLocaleLowerCase();
  const selected = hosts.filter(
    (n) =>
      (!q ||
        `${n.name} ${n.config.host} ${n.config.user} ${tags[n.id]?.text ?? ""}`
          .toLocaleLowerCase()
          .includes(q)) &&
      (mode !== "favorites" || st.favorites.includes(n.id)) &&
      (mode !== "recent" || !!st.recent[n.id]),
  );
  if (mode === "recent")
    selected.sort((a, b) => (st.recent[b.id] ?? 0) - (st.recent[a.id] ?? 0));
  async function remove(n: NodeInfo) {
    if (
      !confirm(
        `删除${n.kind === "folder" ? "文件夹及其中保存的主机" : "保存的主机"}「${n.name}」？已建立的 SSH 会话仍然保留。`,
      )
    )
      return;
    try {
      await api.deleteNode(n.id);
      await st.refreshNodes();
    } catch (e) {
      st.setError(String(e));
    }
  }
  async function folder(parentId = "") {
    const name = prompt("文件夹名称");
    if (!name?.trim()) return;
    try {
      await api.createNode({
        parentId,
        kind: "folder",
        name: name.trim(),
        config: {},
      });
      await st.refreshNodes();
      setExpanded((p) => new Set(p).add(parentId));
    } catch (e) {
      st.setError(String(e));
    }
  }
  async function importConfig() {
    try {
      const plan = await api.importSshConfig(true);
      const summary = [
        `预计新增 ${plan.imported} 个连接，跳过 ${plan.skipped} 个重复或无效配置。`,
        ...plan.warnings,
      ].join("\n");
      if (!plan.imported) {
        window.alert(
          plan.skipped
            ? summary
            : "服务运行机器的 ~/.ssh/config 中没有可导入的主机",
        );
        return;
      }
      if (!window.confirm(summary + "\n是否继续导入？")) return;
      const res = await api.importSshConfig();
      await st.refreshNodes();
      if (res.warnings.length) st.setError(res.warnings.join("\n"));
    } catch (e) {
      st.setError(String(e));
    }
  }
  function row(n: NodeInfo, depth = 0) {
    const isFolder = n.kind === "folder",
      live = st.sessions.some((s) => s.nodeId === n.id && s.state === "active");
    const actions = [
      ...(isFolder
        ? [
            {
              label: "新建主机",
              onClick: () => st.setEditingNode({ parentId: n.id }),
            },
            { label: "新建子文件夹", onClick: () => folder(n.id) },
          ]
        : [
            {
              label: live ? "再开一个连接" : "连接主机",
              onClick: () => st.connectNode(n.id),
            },
            {
              label: "复制连接配置",
              onClick: () =>
                st.setEditingNode({ template: n, parentId: n.parentId }),
            },
            { label: "标签与分组", onClick: () => setOrganize(n) },
          ]),
      {
        label: isFolder ? "编辑文件夹" : "编辑连接",
        onClick: () => st.setEditingNode({ node: n, parentId: n.parentId }),
      },
      { label: "删除", danger: true, onClick: () => remove(n) },
    ];
    return (
      <div
        onContextMenu={(e) => menu.show(e, actions)}
        key={n.id}
        data-current={
          !isFolder &&
          (st.sessions.find((s) => s.id === st.activeId)?.nodeId === n.id ||
            (!st.activeId && st.focusedNodeId === n.id))
        }
        className={`host-row group flex items-center rounded-lg py-1 pr-1 ${st.focusedNodeId === n.id ? "bg-sky-950/60" : "hover:bg-slate-800/60"}`}
        style={{ paddingLeft: 8 + depth * 12 }}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
          onClick={() => {
            if (isFolder)
              setExpanded((p) => {
                const x = new Set(p);
                x.has(n.id) ? x.delete(n.id) : x.add(n.id);
                return x;
              });
            else {
              st.focusNode(n.id);
              const session = st.sessions.find(
                (s) => s.nodeId === n.id && s.state === "active",
              );
              if (session) st.setActive(session.id, true);
            }
          }}
          onDoubleClick={() => {
            if (!isFolder && !live) void st.connectNode(n.id);
          }}
          title={
            isFolder
              ? n.name
              : `${n.config.user ?? ""}@${n.config.host ?? ""} · ${live ? "点击切换，更多菜单可新建连接" : "双击连接"}`
          }
        >
          <span className={`host-symbol ${live ? "online" : ""}`}>
            <Icon name={isFolder ? "folder" : "server"} size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span title={n.name} className="block truncate text-sm">
              {n.name}
            </span>
            {!isFolder && (
              <span className="flex items-center gap-1 text-[11px] text-slate-500">
                <HostTag id={n.id} />
                <span className="truncate">
                  {n.config.user && `${n.config.user}@`}
                  {n.config.host}
                  {n.config.port && n.config.port !== 22
                    ? `:${n.config.port}`
                    : ""}
                </span>
              </span>
            )}
          </span>
          {isFolder && (
            <Icon
              name="chevron"
              size={12}
              style={{
                transform: expanded.has(n.id) ? "rotate(90deg)" : undefined,
              }}
            />
          )}
        </button>
        {!isFolder && (
          <button
            className={`icon-button !w-6 ${st.favorites.includes(n.id) ? "!text-amber-300" : ""}`}
            aria-label={
              st.favorites.includes(n.id)
                ? `取消收藏 ${n.name}`
                : `收藏 ${n.name}`
            }
            onClick={() => st.toggleFavorite(n.id)}
          >
            <Icon name="star" size={14} />
          </button>
        )}
        <button
          aria-label={`${n.name} 操作`}
          aria-haspopup="menu"
          className="icon-button"
          title="更多操作"
          onClick={(e) => menu.show(e, actions)}
        >
          <Icon name="more" size={18} />
        </button>
      </div>
    );
  }
  function tree(
    parent = "",
    seen = new Set<string>(),
    depth = 0,
  ): React.ReactNode {
    return st.nodes
      .filter((n) => n.parentId === parent && !seen.has(n.id))
      .map((n) => (
        <div key={n.id}>
          {row(n, depth)}
          {n.kind === "folder" &&
            expanded.has(n.id) &&
            tree(n.id, new Set([...seen, n.id]), depth + 1)}
        </div>
      ));
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {menu.node}
      {organize !== false && (
        <HostManager
          initial={organize}
          onClose={() => setOrganize(false)}
          onMove={(id) => setExpanded((p) => new Set(p).add(id))}
        />
      )}
      <div className="px-3">
        <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/50 px-3 py-2 text-slate-500">
          <Icon name="search" size={15} />
          <input
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-200 outline-none"
            placeholder="名称、地址、用户或标签"
            aria-label="搜索主机"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {q && (
            <button onClick={() => setQuery("")} aria-label="清空搜索">
              <Icon name="close" size={12} />
            </button>
          )}
        </label>
        <div className="host-filter mt-3 mb-2 flex gap-1">
          {(
            [
              ["all", "全部"],
              ["favorites", "收藏"],
              ["recent", "最近"],
            ] as const
          ).map(([value, label]) => (
            <button
              aria-pressed={mode === value}
              key={value}
              className={`toolbar-button flex-1 ${mode === value ? "selected" : ""}`}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {q || mode !== "all" ? (
          selected.length ? (
            selected.map((n) => row(n))
          ) : (
            <p className="empty-copy">
              {q
                ? "没有匹配的主机"
                : mode === "favorites"
                  ? "点主机旁的星标，收藏常用主机。"
                  : "成功连接后会显示在这里。"}
            </p>
          )
        ) : st.nodes.length ? (
          tree()
        ) : (
          <div className="empty-copy host-empty">
            已有 OpenSSH 配置？
            <button
              className="mt-4 button-secondary w-full text-xs"
              onClick={importConfig}
            >
              从 SSH 配置导入
            </button>
            <p className="mt-2 text-[11px]">
              从工作台所在电脑读取 ~/.ssh/config
            </p>
          </div>
        )}
      </div>
      <div className="flex justify-between border-t border-slate-800 px-3 py-2">
        <span className="text-xs text-slate-500 self-center">
          {hosts.length} 台主机
        </span>
        <div className="flex">
          <button
            className="icon-button"
            disabled={!hosts.length}
            title="批量整理主机"
            aria-label="批量整理主机"
            onClick={() => setOrganize(null)}
          >
            <Icon name="tag" size={16} />
          </button>
          <button
            className="icon-button"
            aria-label="导入服务运行机器的 SSH 配置"
            title="从服务运行机器的 ~/.ssh/config 导入"
            onClick={importConfig}
          >
            <Icon name="upload" size={16} />
          </button>
          <button
            className="icon-button"
            aria-label="新建文件夹"
            onClick={() => folder()}
          >
            <Icon name="folder" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
