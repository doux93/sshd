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
import { useContextMenu } from "../ContextMenu";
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
  const menu = useContextMenu();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [operation, setOperation] = useState("");
  const [history, setHistory] = useState<{ list: string[]; index: number }>({
    list: [],
    index: -1,
  });
  const [editPath, setEditPath] = useState(false);
  const crumbs = useRef<HTMLDivElement>(null);
  const pathInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [history, editPath]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
  const [loadError, setListingError] = useState<{
    message: string;
    target?: string;
    index?: number;
  } | null>(null);
  function setLoadError(message: string) {
    setListingError({ message });
  }
  const [filter, setFilter] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const currentPath = useRef(".");
  const pendingPath = useRef<string | null>(null);
  // Track navigation separately from background refreshes of this folder.
  const navigation = useRef(0);
  const [follow, setFollow] = useState(initial?.follow ?? true);
  useEffect(() => {
    if (!ready) return;
    recent.delete(key);
    recent.set(key, { path, follow });
    if (recent.size > 50) recent.delete(recent.keys().next().value!);
  }, [key, ready, path, follow]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (target: string, index?: number) => {
      const current = ++generation.current;
      if (target !== currentPath.current) navigation.current++;
      pendingPath.current = target;
      setLoading(true);
      setListingError(null);
      try {
        const res = await api.listFiles(sessionId, target);
        if (current !== generation.current) return;
        if (currentPath.current !== res.path) {
          setFilter("");
          setChecked(new Set());
        } else
          setChecked(
            (old) =>
              new Set(
                res.entries
                  .filter(
                    (row) => !row.isDir && !row.isLink && old.has(row.name),
                  )
                  .map((row) => row.name),
              ),
          );
        setHistory((h) => {
          if (index !== undefined && h.list[index] === res.path)
            return { ...h, index };
          if (h.list[h.index] === res.path) return h;
          const list = [...h.list.slice(0, h.index + 1), res.path].slice(-50);
          return { list, index: list.length - 1 };
        });
        currentPath.current = res.path;
        setPath(res.path);
        setReady(true);
        setDraftPath(res.path);
        setEntries(res.entries);
      } catch (err) {
        if (current === generation.current) {
          setListingError({
            message: `无法打开 ${target}：${err instanceof Error ? err.message : String(err)}`,
            target,
            index,
          });
          setDraftPath(currentPath.current);
        }
      } finally {
        if (current === generation.current) {
          pendingPath.current = null;
          setLoading(false);
        }
      }
    },
    [sessionId, setError],
  );

  // A background refresh must not replace a newer, possibly unfinished navigation.
  const refresh = useCallback(
    (origin: string) => {
      if (!mounted.current || currentPath.current !== origin) return;
      if (pendingPath.current !== null && pendingPath.current !== origin)
        return;
      void load(origin);
    },
    [load],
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
      refresh(currentPath.current);
    lastCompleted.current = completed;
  }, [completed, refresh]);

  const lastSave = useRef(saved);
  useEffect(() => {
    if (lastSave.current !== saved) refresh(currentPath.current);
    lastSave.current = saved;
  }, [saved, refresh]);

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
  const doUpload = async (files: FileList | null, directory = false) => {
    if (!files?.length) return;
    if (loading || !ready) {
      setLoadError("请等待目录加载成功后再上传。");
      return;
    }
    const origin = navigation.current;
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
    if (operation) {
      setLoadError("请等待当前文件操作完成。");
      return;
    }
    const existing = list.filter((f) => entries.some((e) => e.name === f.name));
    const revisions = new Map<string, string>();
    try {
      if (list.length + jobs.filter((j) => j.file).length > 100)
        throw Error("上传队列最多保留 100 个文件。");
      if (
        new Set(list.map((f) => f.name)).size !== list.length ||
        list.some((f) => !validSegment(f.name))
      )
        throw Error("存在重复或无效的文件名，请分批选择。");
      if (existing.length) {
        setOperation("正在核对远端文件…");
        for (const f of existing) {
          if (entries.some((e) => e.name === f.name && (e.isDir || e.isLink)))
            throw Error(`${f.name} 是目录或链接，不能覆盖。`);
          const { revision } = await api.uploadRevision(
            sessionId,
            `${path.replace(/\/+$/, "")}/${f.name}`,
          );
          if (!mounted.current) return;
          if (origin !== navigation.current || currentPath.current !== path)
            throw Error("目录已变化，请重新选择。");
          if (!/^[a-f0-9]{64}$/.test(revision))
            throw Error("远端文件校验失败，请刷新。");
          revisions.set(f.name, revision);
        }
        if (
          !window.confirm(
            `覆盖 ${target} · ${path} 中 ${existing.length} 个同名文件？\n${existing
              .slice(0, 6)
              .map((f) => f.name)
              .join(
                "\n",
              )}${existing.length > 6 ? "\n…" : ""}\n若校验后内容变化，将停止覆盖。`,
          )
        )
          return;
      }
      uploadQueue.enqueue(sessionId, target, path, list, {
        recoveryId,
        revisions,
      });
      onTransfers?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setOperation("");
    }
  };
  function full(name: string) {
    return `${path.replace(/\/+$/, "")}/${name}`;
  }
  async function archive() {
    if (operation || !checked.size) return;
    setOperation("正在打包下载…");
    try {
      const blob = await api.downloadArchive(sessionId, path, [...checked]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "sshx-files.zip";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) {
      setError(String(e));
    } finally {
      setOperation("");
    }
  }
  function copy(value: string) {
    if (!navigator.clipboard) {
      setError("当前浏览器不可访问剪贴板");
      return;
    }
    navigator.clipboard
      .writeText(value)
      .catch(() => setError("无法访问剪贴板，请检查浏览器权限。"));
  }

  const remove = async (entry: FileEntry) => {
    const filename = full(entry.name);
    if (
      !window.confirm(
        `删除 ${entry.isLink ? "符号链接（仅删除链接）" : entry.isDir ? "目录(含全部内容)" : "文件"}「${target} · ${filename}」？`,
      )
    )
      return;
    try {
      await api.deleteFile(sessionId, filename, entry.isDir);
      refresh(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const rename = async (entry: FileEntry) => {
    const next = window.prompt(
      `${target} · ${full(entry.name)}\n重命名为`,
      entry.name,
    );
    if (!next || next === entry.name) return;
    if (!validSegment(next)) {
      setLoadError("名称不能包含路径分隔符或特殊目录。");
      return;
    }
    const base = path.replace(/\/+$/, "");
    try {
      await api.renameFile(
        sessionId,
        `${base}/${entry.name}`,
        `${base}/${next}`,
      );
      refresh(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const mkdir = async () => {
    const name = window.prompt("新建目录名称");
    if (!name?.trim()) return;
    if (!validSegment(name.trim())) {
      setLoadError("请输入单个目录名称。");
      return;
    }
    try {
      await api.mkdir(sessionId, `${path.replace(/\/+$/, "")}/${name.trim()}`);
      refresh(path);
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
  const selectable = visible.filter(
    (e) => !e.isDir && !e.isLink && e.mode.startsWith("-"),
  );
  const all =
    selectable.length > 0 && selectable.every((e) => checked.has(e.name));
  const parts = path.split("/").filter(Boolean);
  function selectNames(names: string[], add: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const name of names)
        if (add) next.add(name);
        else next.delete(name);
      return next;
    });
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
      {menu.node}
      <div className="file-toolbar">
        {[-1, 1].map((step) => {
          const dest = history.index + step;
          const label = step < 0 ? "后退" : "前进";
          return (
            <button
              key={step}
              aria-label={label}
              title={label}
              disabled={loading || !history.list[dest]}
              className="icon-button file-history"
              onClick={() => load(history.list[dest], dest)}
            >
              <Icon
                name="arrow"
                size={15}
                style={{ transform: step < 0 ? "rotate(180deg)" : "" }}
              />
            </button>
          );
        })}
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
          className={`directory-form min-w-0 flex-1 ${editPath ? "editing" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (draftPath.trim()) {
              void load(draftPath.trim());
              pathInput.current?.blur();
            }
          }}
        >
          <input
            className="file-path"
            ref={pathInput}
            onFocus={() => setEditPath(true)}
            onBlur={() => setEditPath(false)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                setDraftPath(path);
                e.currentTarget.blur();
              }
            }}
            aria-label="远端目录"
            value={draftPath}
            onChange={(event) => setDraftPath(event.target.value)}
            spellCheck={false}
            title={path}
          />
          {!editPath && ready && (
            <div
              ref={crumbs}
              className="file-crumbs"
              onClick={() => pathInput.current?.focus()}
              title="点击空白处编辑路径"
            >
              <button
                type="button"
                disabled={loading}
                onClick={(e) => {
                  e.stopPropagation();
                  load("/");
                }}
                title="根目录"
              >
                /
              </button>
              {parts.map((part, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={loading}
                  title={parts.slice(0, i + 1).join("/")}
                  onClick={(e) => {
                    e.stopPropagation();
                    load("/" + parts.slice(0, i + 1).join("/"));
                  }}
                >
                  {part}
                </button>
              ))}
              <button
                type="button"
                className="path-edit"
                title="编辑路径"
                aria-label="编辑路径"
              >
                <Icon name="edit" size={14} />
              </button>
            </div>
          )}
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
          disabled={loading || !ready || !!operation}
          onClick={() => choose(false)}
        >
          <Icon name="upload" size={16} />
          <span className="file-action-label">上传</span>
        </button>
        <button
          className="toolbar-button"
          title="上传文件夹，保留目录结构"
          aria-label="上传文件夹"
          disabled={loading || !ready || !!operation}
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
      {operation && (
        <div className="file-selection" role="status">
          {operation}
        </div>
      )}
      {checked.size > 0 && !operation && (
        <div className="file-selection">
          <span>已选 {checked.size} 项</span>
          <button
            disabled={loading}
            title="最多 100 个普通文件，共 64 MiB"
            onClick={archive}
          >
            <Icon name="download" size={14} />
            打包下载
          </button>
          <button onClick={() => copy([...checked].map(full).join("\n"))}>
            复制路径
          </button>
          <button className="ml-auto" onClick={() => setChecked(new Set())}>
            清空选择
          </button>
        </div>
      )}
      {loadError && (
        <div role="alert" className="file-error">
          <span>{loadError.message}</span>
          {loadError.target !== undefined ? (
            <button
              className="toolbar-button"
              onClick={() => load(loadError.target!, loadError.index)}
              disabled={loading}
            >
              重试
            </button>
          ) : (
            <button
              className="toolbar-button"
              onClick={() => setListingError(null)}
            >
              知道了
            </button>
          )}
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
                <th className="check-cell">
                  <input
                    type="checkbox"
                    aria-label="全选当前可见文件"
                    checked={all}
                    disabled={loading || !selectable.length}
                    onChange={(e) =>
                      selectNames(
                        selectable.map((x) => x.name),
                        e.target.checked,
                      )
                    }
                  />
                </th>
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
                <tr
                  key={entry.name}
                  className="group"
                  data-checked={checked.has(entry.name)}
                  onContextMenu={(e) => {
                    if (loading) return;
                    const filename = full(entry.name);
                    menu.show(e, [
                      {
                        label: entry.isDir ? "打开目录" : "下载文件",
                        onClick: () => {
                          if (entry.isDir) void load(filename);
                          else {
                            const a = document.createElement("a");
                            a.href = api.downloadUrl(sessionId, filename);
                            a.download = entry.name;
                            a.click();
                          }
                        },
                      },
                      { label: "复制完整路径", onClick: () => copy(filename) },
                      { label: "复制名称", onClick: () => copy(entry.name) },
                      ...(!entry.isDir && !entry.isLink && onEdit
                        ? [
                            {
                              label: "编辑文本",
                              onClick: () => onEdit(filename),
                            },
                          ]
                        : []),
                      { label: "重命名", onClick: () => rename(entry) },
                      {
                        label: "删除",
                        danger: true,
                        onClick: () => remove(entry),
                      },
                    ]);
                  }}
                >
                  <td className="check-cell">
                    {!entry.isDir &&
                      !entry.isLink &&
                      entry.mode.startsWith("-") && (
                        <input
                          type="checkbox"
                          aria-label={`选择文件 ${entry.name}`}
                          disabled={loading}
                          checked={checked.has(entry.name)}
                          onChange={(e) =>
                            selectNames([entry.name], e.target.checked)
                          }
                        />
                      )}
                  </td>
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
