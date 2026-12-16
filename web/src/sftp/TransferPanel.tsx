import { useAppStore } from "../store";
import { formatSize } from "./formatSize";
import { Icon } from "../components/Icon";
import { uploadQueue, useTransfers, isPending } from "./transfers";
export function TransferPanel({ onClose }: { onClose(): void }) {
  const jobs = useTransfers();
  const sessions = useAppStore((s) => s.sessions);
  const paused = uploadQueue.isPaused;
  const count = jobs.filter(isPending).length;
  const done = jobs.filter((j) => j.status === "completed").length;
  const label = {
    queued: "等待上传",
    uploading: "正在上传",
    saving: "正在保存到主机",
    completed: "已完成",
    failed: "上传失败",
    cancelled: "已取消",
  };
  return (
    <aside
      aria-label="上传队列"
      className="workspace-panel absolute inset-y-0 right-0 z-30 w-96 max-w-full shadow-2xl"
    >
      <header className="panel-heading">
        <div>
          <strong>上传队列</strong>
          <p className="mt-1 text-xs text-slate-400">
            {paused
              ? "当前文件传完后暂停。点击继续可恢复排队任务。"
              : "收起后继续上传，保留最近 100 条成功记录。刷新或关闭网页将丢失队列。"}
          </p>
        </div>
        <button
          aria-label="收起上传队列"
          className="icon-button"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="flex justify-between border-b border-slate-800 px-4 py-2 text-xs">
        <span>
          {done} / {jobs.length} 已完成
        </span>
        <button
          className="inline-flex items-center gap-1 text-sky-300 disabled:opacity-40"
          disabled={!count && !paused}
          onClick={() => uploadQueue.togglePause()}
        >
          <Icon name={paused ? "play" : "pause"} size={14} />
          {paused ? "继续队列" : "暂停队列"}
        </button>
        <button
          className="text-sky-300"
          onClick={() => uploadQueue.clearFinished()}
        >
          清理已结束
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
        {jobs.length === 0 && (
          <p className="empty-copy">
            在文件面板选择或拖入文件。下载任务由浏览器管理。
          </p>
        )}
        {jobs.map((job) => {
          const disconnected = !sessions.some(
            (s) => s.id === job.sessionId && s.state === "active",
          );
          const replacement =
            disconnected && job.recoveryId
              ? sessions.find(
                  (s) =>
                    s.recoveryId === job.recoveryId &&
                    s.target === job.target &&
                    s.state === "active" &&
                    s.hasFiles,
                )
              : undefined;
          return (
            <article
              key={job.id}
              className="rounded-lg border border-slate-700 p-3"
            >
              <div className="flex items-center gap-2">
                <strong
                  title={job.name}
                  className="min-w-0 flex-1 truncate text-sm"
                >
                  {job.name}
                </strong>
                <span
                  className={`shrink-0 text-xs ${job.status === "failed" ? "text-rose-300" : job.status === "completed" ? "text-emerald-300" : "text-slate-400"}`}
                >
                  {paused && job.status === "queued"
                    ? "已暂停"
                    : label[job.status]}
                </span>
              </div>
              <p
                className="mt-2 truncate font-mono text-[11px] text-slate-400"
                title={`${job.target}:${job.path}`}
              >
                {job.target} · {job.path}
              </p>
              <progress
                aria-label={`上传进度 ${job.name}`}
                className="mt-2 h-1.5 w-full accent-sky-500"
                max={100}
                value={
                  job.status === "completed"
                    ? 100
                    : job.size
                      ? Math.min(100, (job.loaded / job.size) * 100)
                      : 0
                }
              />
              <div className="mt-2 flex justify-between text-xs text-slate-400">
                <span>
                  {formatSize(job.loaded)} / {formatSize(job.size)}
                </span>
                {isPending(job) ? (
                  <button
                    className="text-sky-300"
                    onClick={() => uploadQueue.cancel(job.id)}
                  >
                    取消上传
                  </button>
                ) : (
                  ["failed", "cancelled"].includes(job.status) && (
                    <button
                      className="text-sky-300"
                      disabled={disconnected && !replacement}
                      onClick={() => {
                        if (
                          replacement &&
                          !window.confirm(
                            `在恢复的会话 ${replacement.label} 中重新上传到 ${job.path}？${job.revision ? "仅当原文件内容未变化时覆盖。" : "同名文件不会被覆盖。"}`,
                          )
                        )
                          return;
                        uploadQueue.retry(job.id, replacement);
                      }}
                    >
                      {replacement
                        ? "在恢复的会话中重试"
                        : disconnected
                          ? "原会话已断开"
                          : "重试上传"}
                    </button>
                  )
                )}
              </div>
              {job.error && (
                <p className="mt-2 break-words text-xs text-amber-300">
                  {job.error}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </aside>
  );
}
