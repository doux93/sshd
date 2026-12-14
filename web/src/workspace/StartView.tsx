import { useAppStore } from "../store";
import { getMode } from "../api/client";
import { Icon } from "../components/Icon";

export function StartView({
  onSessions,
  onRestore,
}: {
  onSessions(): void;
  onRestore(): void;
}) {
  const st = useAppStore();
  const hosts = st.nodes.filter((n) => n.kind === "connection");
  const focus = hosts.find((n) => n.id === st.focusedNodeId);
  const live = st.sessions.filter((s) => s.state === "active");
  const recovery = st.recoveries.length;
  const canRestore = getMode() === "local" && recovery > 0;
  const title =
    focus?.name ??
    (recovery
      ? "继续远端工作"
      : hosts.length
        ? "选择一台主机"
        : "从一台主机开始");
  const info = focus
    ? `${focus.config.user ?? ""}@${focus.config.host}:${focus.config.port || 22}`
    : recovery
      ? `已保存 ${recovery} 个 tmux 终端，可重新接入仍在运行的任务。`
      : hosts.length
        ? "双击左侧主机连接，或从会话库找回后台终端。"
        : "保存常用主机，或临时连接一次。你也可以从左侧导入 SSH 配置。";
  return (
    <div className="start-canvas">
      <section className="start-view">
        <div className="start-intro">
          <div className="start-art" aria-hidden="true">
            <svg
              viewBox="0 0 208 116"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path
                d="M96 68h35a14 14 0 0014-14V37h25m-42 31a14 14 0 0117 14v4h24"
                strokeDasharray="3 5"
              />
              {[22, 73].map((y) => (
                <g key={y} transform={`translate(154 ${y})`}>
                  <rect
                    width="44"
                    height="28"
                    rx="6"
                    fill="var(--surface-panel)"
                  />
                  <path d="M10 14h.2m7 0h.2m8 0h9" strokeWidth="3" />
                </g>
              ))}
              <rect
                x="10"
                y="14"
                width="104"
                height="84"
                rx="12"
                fill="var(--surface-panel)"
              />
              <path d="M10 35h104M24 25h.2m8 0h.2m8 0h.2" />
              <path d="m35 55 12 11-12 11m22 0h24" strokeWidth="4" />
            </svg>
          </div>
          <div className="min-w-0">
            <h1>{title}</h1>
            <p>{info}</p>
          </div>
        </div>
        <div className="start-actions">
          {focus ? (
            <button
              className="button-primary"
              disabled={st.connecting}
              onClick={() => st.connectNode(focus.id)}
            >
              <Icon name="terminal" />
              连接这台主机
            </button>
          ) : canRestore ? (
            <button className="button-primary" onClick={onRestore}>
              <Icon name="refresh" size={16} />
              恢复工作区
            </button>
          ) : (
            <button
              className="button-primary"
              onClick={() => st.setEditingNode({ parentId: "" })}
            >
              <Icon name="plus" size={16} />
              {hosts.length ? "添加主机" : "新建第一台主机"}
            </button>
          )}
          {live.length || recovery ? (
            <button className="button-secondary" onClick={onSessions}>
              <Icon name="terminal" size={16} />
              打开会话库
            </button>
          ) : (
            <button
              className="button-secondary"
              onClick={() => st.setQuickConnectOpen(true)}
            >
              <Icon name="bolt" size={15} />
              临时连接
            </button>
          )}
        </div>
        {live.length > 0 ? (
          <div className="start-links">
            <h2>正在运行 · {live.length}</h2>
            {live.slice(0, 4).map((s) => (
              <button
                key={s.id}
                title={s.target}
                onClick={() => st.setActive(s.id)}
              >
                <span className="status-dot bg-emerald-400" />
                <span className="truncate">{s.label}</span>
                <code className="ml-auto truncate">{s.target}</code>
                <Icon name="arrow" size={15} />
              </button>
            ))}
          </div>
        ) : (
          <div className="start-links">
            <h2>常用快捷键</h2>
            {[
              ["切换终端", "Alt", "1–9"],
              ["搜索终端", "Ctrl", "Shift", "F"],
              ["调整字号", "Ctrl", "+ / −"],
            ].map(([label, ...keys]) => (
              <div key={label}>
                <span className="mr-auto">{label}</span>
                {keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
