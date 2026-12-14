// SFTP file panel. Follows the terminal's directory (OSC 7) when
// "跟随终端" is on — the FinalShell behaviour, done with real shell
// integration instead of guesswork.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type FileEntry } from "../api/client";
import { useAppStore } from "../store";
import { uploadQueue, useTransfers, isPending } from "./transfers";
import { Icon } from "../components/Icon";

import { Modal } from "../components/Modal";
import { folderPaths, validSegment } from "./folders";
import { formatSize } from "./formatSize";

// Keep paths in memory only. A recovered terminal can reuse its last directory.
const recent = new Map<string, { path: string; follow: boolean }>();
const modified = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
type SortKey = "name" | "size" | "modTime";
function parentOf(p: string): string {
  const trimmed = p.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) return "/";
  return trimmed.slice(0, idx);
}

export function FilePanel({
  sessionId,
  onEdit,
  saved,
  onTransfers,
  onClose,
}: {
  sessionId: string;
  onEdit?(path: string): void;
  saved?: number;
  onTransfers?(): void;
  onClose?(): void;
}) {
  const jobs = useTransfers();
  const target = useAppStore(
    (s) => s.sessions.find((x) => x.id === sessionId)?.target ?? sessionId,
  );
  const recoveryId = useAppStore(
    (s) => s.sessions.find((x) => x.id === sessionId)?.recoveryId,
  );
  const key = JSON.stringify([target, recoveryId || sessionId]);
  const [initial] = useState(() => recent.get(key));
  const [folder, setFolder] = useState<{
    files: File[];
    name: string;
    path: string;
  } | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({
    key: "name",
    ascending: true,
  });
  const completed = jobs
    .filter((j) => j.sessionId === sessionId && j.status === "completed")
    .map((j) => j.id)
    .join(",");
  const pending = jobs.filter(
    (j) => j.sessionId === sessionId && isPending(j),
  ).length;
  const generation = useRef(0);
  const terminalCwd = useAppStore(
    (s) => s.sessions.find((x) => x.id === sessionId)?.cwd ?? "",
  );
  const setError = useAppStore((s) => s.setError);

  const [path, setPath] = useState(".");
  const [draftPath, setDraftPath] = useState(".");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const currentPath = useRef(".");
  const [follow, setFollow] = useState(initial?.follow ?? true);
  useEffect(() => {
    if (!ready) return;
    recent.delete(key);
    recent.set(key, { path, follow });
    if (recent.size > 50) recent.delete(recent.keys().next().value!);
  }, [key, ready, path, follow]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (target: string) => {
      const current = ++generation.current;
      setLoading(true);
      setLoadError("");
      try {
        const res = await api.listFiles(sessionId, target);
        if (current !== generation.current) return;
        if (currentPath.current !== res.path) setFilter("");
        currentPath.current = res.path;
        setPath(res.path);
        setReady(true);
        setDraftPath(res.path);
        setEntries(res.entries);
      } catch (err) {
        if (current === generation.current) {
          setLoadError(
            `无法打开 ${target}：${err instanceof Error ? err.message : String(err)}`,
          );
          setDraftPath(currentPath.current);
        }
      } finally {
        if (current === generation.current) setLoading(false);
      }
    },
    [sessionId, setError],
  );

  // Initial listing (remote home directory).
  useEffect(() => {
    load(initial?.path ?? ".");
    return () => {
      generation.current++;
    };
  }, [load]);
  const lastCompleted = useRef(completed);
  useEffect(() => {
    if (completed && lastCompleted.current !== completed)
      void load(currentPath.current);
    lastCompleted.current = completed;
  }, [completed, load]);

  const lastSave = useRef(saved);
  useEffect(() => {
    if (lastSave.current !== saved) void load(currentPath.current);
    lastSave.current = saved;
  }, [saved, load]);

  // Follow the terminal's cwd when enabled.
  useEffect(() => {
    if (follow && terminalCwd && terminalCwd !== path) load(terminalCwd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalCwd, follow]);

  function choose(directory: boolean) {
    const input = fileInputRef.current;
    if (!input) return;
    if (directory && !("webkitdirectory" in input)) {
      setLoadError("请使用支持文件夹选择的浏览器。");
      return;
    }
    input.webkitdirectory = directory;
    input.click();
  }
  const doUpload = (files: FileList | null, directory = false) => {
    if (!files?.length) return;
    if (loading || !ready) {
      setLoadError("请等待目录加载成功后再上传。");
      return;
    }
    const list = Array.from(files);
    if (directory) {
      try {
        if (list.length > 100)
          throw new Error("文件夹超过 100 个文件，请分批选择子目录。");
        const name = folderPaths(list)[0].split("/")[0];
        setFolder({ files: list, name, path });
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const existing = list.filter((f) => entries.some((e) => e.name === f.name));
    if (
      existing.length &&
      !window.confirm(
        `覆盖目标目录中 ${existing.length} 个同名文件？上传失败会保留原文件。`,
      )
    )
      return;
    try {
      uploadQueue.enqueue(sessionId, target, path, list, { recoveryId });
      onTransfers?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };

  const remove = async (entry: FileEntry) => {
    const target = `${path.replace(/\/+$/, "")}/${entry.name}`;
    if (
      !window.confirm(
        `删除 ${entry.isLink ? "符号链接（仅删除链接）" : entry.isDir ? "目录(含全部内容)" : "文件"}「${entry.name}」?`,
      )
    )
      return;
    try {
      await api.deleteFile(sessionId, target, entry.isDir);
      load(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const rename = async (entry: FileEntry) => {
    const next = window.prompt("重命名为", entry.name);
    if (!next || next === entry.name) return;
    const base = path.replace(/\/+$/, "");
    try {
      await api.renameFile(
        sessionId,
        `${base}/${entry.name}`,
        `${base}/${next}`,
      );
      load(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const mkdir = async () => {
    const name = window.prompt("新建目录名称");
    if (!name?.trim()) return;
    try {
      await api.mkdir(sessionId, `${path.replace(/\/+$/, "")}/${name.trim()}`);
      load(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const visible = useMemo(() => {
    const query = filter.toLocaleLowerCase();
    return entries
      .filter((entry) => entry.name.toLocaleLowerCase().includes(query))
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        const byName = a.name.localeCompare(b.name, undefined, {
          numeric: true,
          sensitivity: "base",
        });
        const order =
          sort.key === "name" ? byName : a[sort.key] - b[sort.key] || byName;
        return sort.ascending ? order : -order;
      });
  }, [entries, filter, sort]);
  function heading(key: SortKey, label: string) {
    const selected = sort.key === key;
    return (
      <th
        className={key === "modTime" ? "file-time" : ""}
        aria-sort={
          selected ? (sort.ascending ? "ascending" : "descending") : "none"
        }
      >
        <button
          aria-label={label}
          title={`按${label}排序`}
          onClick={() =>
            setSort({
              key,
              ascending: selected ? !sort.ascending : key === "name",
            })
          }
        >
          {label}
          <span aria-hidden="true">
            {selected ? (sort.ascending ? " ↑" : " ↓") : ""}
          </span>
        </button>
      </th>
    );
  }
  const folderError = folder
    ? !validSegment(folder.name)
      ? "请输入有效的目录名称"
      : folder.path !== path
        ? "当前目录已变化，请重新选择"
        : entries.some((e) => e.name === folder.name)
          ? "已存在同名文件或目录，请换个名称"
          : jobs.filter((j) => j.file).length + folder.files.length > 100
            ? "队列将超过 100 个文件，请先清理已结束的任务"
            : ""
    : "";
  return (
    <section
      aria-label="远端文件"
      aria-busy={loading}
      className={`file-panel ${dragging ? "file-drop-active" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes("Files")) {
          dragDepth.current++;
          setDragging(true);
        }
      }}
      onDragLeave={() => {
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (
          Array.from(event.dataTransfer.items).some(
            (item) => item.webkitGetAsEntry?.()?.isDirectory,
          )
        ) {
          setLoadError("请点击「上传文件夹」以保留目录结构。");
          return;
        }
        doUpload(event.dataTransfer.files);
      }}
    >
      <div className="file-toolbar">
        <button
          className="icon-button"
          aria-label="上级目录"
          title="上级目录"
          disabled={loading || !ready || path === "/"}
          onClick={() => load(parentOf(path))}
        >
          <Icon
            name="chevron"
            size={16}
            style={{ transform: "rotate(-90deg)" }}
          />
        </button>
        <button
          className="icon-button file-home"
          title="返回主目录"
          aria-label="返回主目录"
          disabled={loading}
          onClick={() => load(".")}
        >
          <Icon name="home" size={16} />
        </button>
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (draftPath.trim()) void load(draftPath.trim());
          }}
        >
          <input
            className="file-path"
            aria-label="远端目录"
            value={draftPath}
            onChange={(event) => setDraftPath(event.target.value)}
            spellCheck={false}
            title={path}
          />
        </form>
        <button
          className="icon-button"
          aria-label="刷新目录"
          title="刷新目录"
          disabled={loading}
          onClick={() => load(path)}
        >
          <Icon name="refresh" size={16} />
        </button>
        <button
          className="icon-button"
          aria-label="新建目录"
          title="新建目录"
          disabled={loading || !ready}
          onClick={mkdir}
        >
          <Icon name="folderPlus" size={16} />
        </button>
        <button
          className="toolbar-button"
          aria-label="上传文件"
          title="上传文件，也可拖入此区域"
          disabled={loading || !ready}
          onClick={() => choose(false)}
        >
          <Icon name="upload" size={16} />
          <span className="file-action-label">上传</span>
        </button>
        <button
          className="toolbar-button"
          title="上传文件夹，保留目录结构"
          aria-label="上传文件夹"
          disabled={loading || !ready}
          onClick={() => choose(true)}
        >
          <Icon name="folderUp" size={16} />
          <span className="file-action-label">上传文件夹</span>
        </button>
        {onClose && (
          <button
            className="icon-button"
            aria-label="收起文件面板"
            title="收起文件面板"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            doUpload(event.target.files, event.target.webkitdirectory);
            event.target.webkitdirectory = false;
            event.target.value = "";
          }}
        />
      </div>
      <div className="file-filterbar">
        <label className="file-filter">
          <Icon name="search" size={14} />
          <input
            aria-label="筛选文件"
            placeholder="筛选当前目录"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </label>
        <span className="text-xs text-slate-400">
          {loading
            ? "加载中…"
            : filter
              ? `${visible.length} / ${entries.length} 项`
              : `${entries.length} 项`}
        </span>
        <label
          className="ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-slate-400"
          title="终端切换目录时自动跟随，需要开启 Shell 集成"
        >
          <input
            type="checkbox"
            checked={follow}
            onChange={(event) => setFollow(event.target.checked)}
          />
          跟随终端
        </label>
      </div>
      {loadError && (
        <div role="alert" className="file-error">
          <span>{loadError}</span>
          <button
            className="toolbar-button"
            onClick={() => load(path)}
            disabled={loading}
          >
            重试
          </button>
        </div>
      )}
      {pending > 0 && (
        <button
          className="border-b border-slate-700 px-3 py-2 text-left text-xs text-sky-300"
          onClick={onTransfers}
        >
          {pending} 个上传任务进行中 · 查看队列
        </button>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {!visible.length ? (
          <p className="empty-copy !py-5 !text-xs">
            {loading
              ? "正在读取远端目录…"
              : loadError && !ready
                ? "目录尚未加载，请重试。"
                : filter
                  ? "没有匹配的文件"
                  : "目录为空，可拖入文件上传。"}
          </p>
        ) : (
          <table className="file-table">
            <thead>
              <tr>
                {heading("name", "名称")}
                {heading("size", "大小")}
                {heading("modTime", "修改时间")}
                <th className="file-mode">权限</th>
                <th>
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry) => (
                <tr key={entry.name} className="group">
                  <td>
                    {entry.isDir ? (
                      <button
                        className="file-entry"
                        title={`打开目录 ${entry.name}`}
                        disabled={loading}
                        onClick={() =>
                          load(`${path.replace(/\/+$/, "")}/${entry.name}`)
                        }
                      >
                        <Icon
                          name={entry.isLink ? "link" : "folder"}
                          size={16}
                        />
                        <span className="truncate">{entry.name}</span>
                      </button>
                    ) : (
                      <a
                        className="file-entry"
                        title={`下载 ${entry.name}`}
                        download={entry.name}
                        href={api.downloadUrl(
                          sessionId,
                          `${path.replace(/\/+$/, "")}/${entry.name}`,
                        )}
                      >
                        <Icon name={entry.isLink ? "link" : "file"} size={16} />
                        <span className="truncate">{entry.name}</span>
                      </a>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-right text-slate-400">
                    {entry.isDir ? "—" : formatSize(entry.size)}
                  </td>
                  <td
                    className="file-time text-slate-400"
                    title={new Date(entry.modTime).toLocaleString()}
                  >
                    {entry.modTime ? modified.format(entry.modTime) : "—"}
                  </td>
                  <td className="file-mode font-mono text-slate-400">
                    {entry.mode}
                  </td>
                  <td>
                    <span className="file-row-actions">
                      {onEdit && !entry.isDir && !entry.isLink && (
                        <button
                          className="icon-button text-xs"
                          title="编辑文本"
                          aria-label={`编辑 ${entry.name}`}
                          disabled={loading}
                          onClick={() =>
                            onEdit(`${path.replace(/\/+$/, "")}/${entry.name}`)
                          }
                        >
                          <Icon name="edit" size={15} />
                        </button>
                      )}
                      <button
                        className="icon-button"
                        aria-label={`重命名 ${entry.name}`}
                        title="重命名"
                        disabled={loading}
                        onClick={() => rename(entry)}
                      >
                        <Icon name="rename" size={15} />
                      </button>
                      <button
                        className="icon-button hover:!text-rose-300"
                        aria-label={`删除 ${entry.name}`}
                        title="删除"
                        disabled={loading}
                        onClick={() => remove(entry)}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {folder && (
        <Modal labelledBy="folder-title" onClose={() => setFolder(null)}>
          <div className="modal-heading">
            <div>
              <h2 id="folder-title">上传文件夹</h2>
              <p>
                共 {folder.files.length} 个文件 ·{" "}
                {formatSize(folder.files.reduce((n, f) => n + f.size, 0))} ·
                保留子目录，跳过空目录
              </p>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (folderError || loading) return;
              try {
                uploadQueue.enqueue(
                  sessionId,
                  target,
                  folder.path,
                  folder.files,
                  { folderName: folder.name, recoveryId },
                );
                setFolder(null);
                onTransfers?.();
              } catch (e) {
                setFolder(null);
                setError(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            <p className="mb-3 break-all rounded-lg bg-slate-800 p-3 font-mono text-xs">
              {target} · {folder.path}
            </p>
            <label className="block text-sm">
              新目录名称
              <input
                className="file-path mt-2"
                data-autofocus
                value={folder.name}
                onChange={(e) => setFolder({ ...folder, name: e.target.value })}
              />
            </label>
            <p
              role="status"
              className={`mt-2 text-xs ${folderError ? "text-amber-300" : "text-slate-400"}`}
            >
              {folderError ||
                "仅创建新目录，不合并或覆盖。取消后，已上传的文件仍会保留。"}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="button-secondary"
                onClick={() => setFolder(null)}
              >
                取消
              </button>
              <button
                className="button-primary"
                disabled={!!folderError || loading}
              >
                开始上传
              </button>
            </div>
          </form>
        </Modal>
      )}
      {dragging && (
        <div className="file-drop-hint" aria-hidden="true">
          <Icon name="upload" size={24} />
          <span>松开上传到当前目录</span>
        </div>
      )}
    </section>
  );
}
