import { useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  connectionError,
  type RecoveryInfo,
} from "../api/client";
import { Modal } from "../components/Modal";
import { useAppStore } from "../store";
import { readPreference, stringList } from "./preferences";

export function planWorkspace(records: RecoveryInfo[]) {
  const saved = readPreference<{ ordered?: unknown; active?: unknown } | null>(
    "tmuxWorkspace",
    null,
  );
  const byId = new Map(records.map((row) => [row.id, row]));
  const ordered = stringList(saved?.ordered).filter((id) => byId.has(id));
  const rows = [
    ...ordered.map((id) => byId.get(id)!),
    ...records.filter((row) => !ordered.includes(row.id)),
  ];
  return { rows, ordered, active: saved?.active };
}

// Resolve each identity through the existing resume endpoint, even when a
// previous view of it looked live. Never trust a key or create a new shell.
export async function restoreSelected(
  rows: RecoveryInfo[],
  active: unknown,
  signal: AbortSignal,
  report: (id: string, status: string) => void,
) {
  const opened = new Map<string, string>();
  for (const row of rows) {
    if (signal.aborted) break;
    report(row.id, "正在接入…");
    try {
      const result = await api.resumeRecovery(row.id, {}, { signal });
      if (signal.aborted) break;
      if (result.recoveryId !== row.id || result.state !== "active")
        throw new Error("终端状态已变化，请单独恢复");
      useAppStore.getState().openRecovered(result);
      opened.set(row.id, result.id);
      report(row.id, "已打开");
    } catch (e) {
      if (signal.aborted) break;
      report(
        row.id,
        e instanceof ApiError && e.hostKey
          ? "请在会话库单独核对主机指纹"
          : connectionError(e),
      );
    }
  }
  const focus = typeof active === "string" && opened.get(active);
  if (focus && !signal.aborted) useAppStore.getState().setActive(focus);
  return opened;
}

export function WorkspaceRestore({ onClose }: { onClose(): void }) {
  const [plan] = useState(() =>
    planWorkspace(useAppStore.getState().recoveries),
  );
  const [selected, setSelected] = useState(new Set(plan.ordered));
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => () => current.current?.abort(), []);
  const rows = plan.rows.filter((r) => selected.has(r.id));
  async function run() {
    if (!rows.length || current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setNotice("");
    const opened = await restoreSelected(
      rows,
      plan.active,
      controller.signal,
      (id, msg) => setProgress((prev) => ({ ...prev, [id]: msg })),
    );
    current.current = null;
    setBusy(false);
    setSelected(
      new Set(rows.filter((r) => !opened.has(r.id)).map((r) => r.id)),
    );
    const st = useAppStore.getState();
    void st.refresh().catch((e) => st.setError(String(e)));
    if (opened.size === rows.length) {
      onClose();
      return;
    }
    if (controller.signal.aborted)
      setProgress((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([, v]) => v !== "正在接入…"),
        ),
      );
    setNotice(
      `${controller.signal.aborted ? "已停止。" : ""}已打开 ${opened.size} 个终端，剩余 ${rows.length - opened.size} 个可单独处理。`,
    );
  }
  return (
    <Modal
      labelledBy="restore-title"
      busy={busy}
      onClose={onClose}
      className="max-w-xl"
    >
      <div className="modal-heading">
        <div>
          <h2 id="restore-title">恢复工作区</h2>
          <p>按上次打开的顺序接回所选 tmux 终端。不会新建 Shell 或重放输入。</p>
        </div>
      </div>
      <div className="flex justify-between text-xs text-slate-400">
        <span>
          已选 {rows.length} / {plan.rows.length}
        </span>
        <button
          disabled={busy}
          className="text-sky-300"
          onClick={() =>
            setSelected(
              new Set(
                selected.size === plan.rows.length
                  ? []
                  : plan.rows.map((r) => r.id),
              ),
            )
          }
        >
          {selected.size === plan.rows.length ? "取消全选" : "全选"}
        </button>
      </div>
      <div className="my-3 max-h-[45dvh] overflow-auto divide-y divide-slate-800 rounded-xl border border-slate-700">
        {plan.rows.map((row) => (
          <label
            key={row.id}
            className="flex cursor-pointer items-start gap-3 p-3 hover:bg-slate-800"
          >
            <input
              type="checkbox"
              className="mt-1"
              aria-label={`恢复 ${row.label}`}
              checked={selected.has(row.id)}
              disabled={busy}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(row.id);
                else next.delete(row.id);
                setSelected(next);
              }}
            />
            <div className="min-w-0 flex-1">
              <strong className="block truncate text-sm">{row.label}</strong>
              <p className="mt-1 break-all font-mono text-xs text-slate-400">
                {row.target}
              </p>
              {progress[row.id] && (
                <p
                  className={`mt-1 break-words text-xs ${progress[row.id] === "已打开" ? "text-emerald-300" : "text-amber-300"}`}
                >
                  {progress[row.id]}
                </p>
              )}
            </div>
            <span className="text-xs text-slate-400">
              {row.id === plan.active
                ? "上次焦点"
                : row.liveSessionId
                  ? "在线"
                  : plan.ordered.includes(row.id)
                    ? "上次打开"
                    : "待接入"}
            </span>
          </label>
        ))}
      </div>
      <p role="status" className="text-sm text-slate-400">
        {notice}
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <button
          className="button-secondary"
          onClick={() => (busy ? current.current?.abort() : onClose())}
        >
          {busy ? "停止恢复" : "关闭"}
        </button>
        <button
          className="button-primary"
          disabled={busy || !rows.length}
          onClick={run}
        >
          {busy ? "恢复中…" : `恢复所选 (${rows.length})`}
        </button>
      </div>
    </Modal>
  );
}
