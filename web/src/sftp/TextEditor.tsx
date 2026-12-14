import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { api, ApiError } from "../api/client";
import { Modal } from "../components/Modal";
import { useAppStore } from "../store";

export interface EditingFile {
  sessionId: string;
  target: string;
  recoveryId?: string;
  path: string;
}

// Report the first differing line without building an O(n²) diff matrix.
export function firstDifference(a: string, b: string) {
  if (a === b) return null;
  let line = 1,
    offset = 0;
  for (let i = 0; i < a.length && a[i] === b[i]; i++) {
    if (a[i] === "\n") {
      line++;
      offset = i + 1;
    }
  }
  return { line, offset };
}

export function TextEditor({
  file,
  onClose,
  onSaved,
}: {
  file: EditingFile;
  onClose(): void;
  onSaved(): void;
}) {
  const [original, setOriginal] = useState<{
    content: string;
    revision: string;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"load" | "save" | "compare" | null>("load");
  const [remote, setRemote] = useState<typeof original>(null);
  const [wrap, setWrap] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const edit = useRef<HTMLTextAreaElement>(null);
  const reference = useRef<HTMLTextAreaElement>(null);
  const comparison = remote?.content.replaceAll("\r\n", "\n");
  const difference =
    comparison !== undefined ? firstDifference(draft, comparison) : null;
  function showDifference() {
    if (!difference) return;
    for (const area of [reference.current, edit.current]) {
      if (!area) continue;
      const start = difference.offset;
      const next = area.value.indexOf("\n", start);
      area.focus();
      area.setSelectionRange(start, next === -1 ? area.value.length : next);
      if (!wrap)
        area.scrollTop = Math.max(
          0,
          (difference.line - 3) * parseFloat(getComputedStyle(area).lineHeight),
        );
    }
  }
  function trackCursor() {
    const area = edit.current;
    if (!area) return;
    const lines = area.value.slice(0, area.selectionStart).split("\n");
    setCursor({
      line: lines.length,
      column: Array.from(lines.at(-1) ?? "").length + 1,
    });
  }
  function download() {
    const link = document.createElement("a");
    link.download = (file.path.split("/").at(-1) || "draft") + ".draft.txt";
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/plain;charset=utf-8" }),
    );
    link.href = url;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [backup, setBackup] = useState(false);
  const generation = useRef(0);
  const sessionId = useAppStore(
    (st) =>
      st.sessions.find(
        (s) =>
          s.state === "active" &&
          (s.id === file.sessionId ||
            (file.recoveryId && file.recoveryId === s.recoveryId)),
      )?.id,
  );
  const crlf = original?.content.includes("\r\n");
  const content = crlf ? draft.replaceAll("\n", "\r\n") : draft;
  const dirty = !!original && content !== original.content;
  const bytes = new TextEncoder().encode(content).length;
  const changed = !!remote && remote.revision !== original?.revision;
  const canSave =
    dirty && !busy && !changed && !!sessionId && bytes <= 512 * 1024;
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  async function load() {
    if (
      !sessionId ||
      (dirty && !window.confirm("丢弃本地修改并重新读取远端文件？"))
    )
      return;
    const current = ++generation.current;
    setBusy("load");
    setError("");
    setNotice("");
    try {
      const text = await api.readText(sessionId, file.path);
      if (current !== generation.current) return;
      setOriginal(text);
      setRemote(null);
      setCursor({ line: 1, column: 1 });
      setDraft(text.content.replaceAll("\r\n", "\n"));
    } catch (e) {
      if (current === generation.current) setError(String(e));
    } finally {
      if (current === generation.current) setBusy(null);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, []);
  async function compare(conflict = false) {
    if (!sessionId) return;
    setBusy("compare");
    setNotice("");
    if (!conflict) setError("");
    try {
      const snapshot = await api.readText(sessionId, file.path);
      setRemote(snapshot);
    } catch (e) {
      setRemote(null);
      setError(`无法读取当前远端版本，草稿已保留。${String(e)}`);
    } finally {
      setBusy(null);
    }
  }
  function useCurrentBase() {
    if (
      !remote ||
      !window.confirm(
        "保留本地草稿，并将对照中的远端版本作为新基准？下次保存会替换远端内容并默认备份。",
      )
    )
      return;
    setOriginal(remote);
    setBackup(true);
    setRemote(null);
    setError("");
    setNotice("已保留草稿并开启备份，请核对后再保存。");
  }
  async function save() {
    if (!canSave || !sessionId || !original) return;
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const result = await api.saveText(
        sessionId,
        file.path,
        original.revision,
        content,
        backup,
      );
      setOriginal({ content, revision: result.revision });
      setRemote(null);
      setNotice(
        result.backup
          ? `已保存，原文件备份到 ${result.backup}`
          : "已保存到远端",
      );
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setError("远端内容可能已变化，未覆盖。请核对远端版本，或先下载草稿。");
        await compare(true);
      } else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  function close() {
    if (busy !== "save" && (!dirty || window.confirm("放弃未保存的修改？")))
      onClose();
  }
  return (
    <Modal
      labelledBy="editor-title"
      className={remote ? "editor-card max-w-6xl" : "editor-card max-w-4xl"}
      busy={busy === "save"}
      onClose={close}
    >
      <div className="modal-heading">
        <div className="min-w-0">
          <h2 id="editor-title">编辑远端文件{dirty ? " · 未保存" : ""}</h2>
          <p className="break-all font-mono" title={file.path}>
            {file.target} · {file.path}
          </p>
        </div>
        <button
          className="button-secondary"
          onClick={close}
          disabled={busy === "save"}
        >
          关闭
        </button>
      </div>
      {original && (
        <div className="editor-tools">
          <button className="toolbar-button" onClick={download}>
            <Icon name="download" size={15} />
            下载草稿
          </button>
          <button
            className={`toolbar-button ${remote ? "selected" : ""}`}
            disabled={!!busy || !sessionId}
            onClick={() => compare()}
          >
            <Icon name="compare" size={14} />
            {remote ? "刷新对照" : "对照远端"}
          </button>
          {remote &&
            (difference ? (
              <button
                className="toolbar-button text-amber-300"
                onClick={showDifference}
                title="定位到第一处差异"
              >
                首处差异 · 第 {difference.line} 行
              </button>
            ) : (
              <span className="text-xs text-slate-400">
                {content === remote.content ? "内容相同" : "仅换行格式不同"}
              </span>
            ))}
          <label className="ml-auto flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={wrap}
              onChange={(e) => setWrap(e.target.checked)}
            />
            自动换行
          </label>
        </div>
      )}
      {original && (
        <div className={`editor-grid ${remote ? "comparing" : ""}`}>
          <div className="editor-pane">
            {remote && <div className="editor-caption">本地草稿 · 可编辑</div>}
            <textarea
              ref={edit}
              onSelect={trackCursor}
              aria-label="文件内容"
              data-autofocus
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              wrap={wrap ? "soft" : "off"}
              value={draft}
              readOnly={!!busy}
              onChange={(e) => {
                setDraft(e.target.value);
                setNotice("");
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  if (!e.nativeEvent.isComposing) void save();
                }
              }}
            />
          </div>
          {remote && (
            <div className="editor-pane">
              <div className="editor-caption">
                远端版本 · 只读{" "}
                <button
                  disabled={!!busy}
                  className="ml-auto text-sky-300"
                  onClick={() => setRemote(null)}
                >
                  收起对照
                </button>
              </div>
              <textarea
                ref={reference}
                aria-label="远端当前内容"
                readOnly
                spellCheck={false}
                wrap={wrap ? "soft" : "off"}
                value={comparison}
              />
            </div>
          )}
        </div>
      )}
      <div className="my-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
        <span>
          行 {cursor.line}，列 {cursor.column} · UTF-8 · {crlf ? "CRLF" : "LF"}{" "}
          · {bytes.toLocaleString()} 字节
          {bytes > 524288 && (
            <strong className="text-rose-300"> · 超出 512 KiB 上限</strong>
          )}
        </span>
        <label className="ml-auto flex items-center gap-2">
          <input
            type="checkbox"
            checked={backup}
            disabled={!!busy}
            onChange={(e) => setBackup(e.target.checked)}
          />
          保存前在同目录备份
        </label>
      </div>
      {!sessionId && (
        <p role="alert" className="text-sm text-amber-300">
          连接已断开，草稿仅保留在本页。可下载草稿，或等待保活终端恢复。
        </p>
      )}
      {error && (
        <p role="alert" className="break-all text-sm text-rose-300">
          {error}
        </p>
      )}
      <p role="status" className="break-all text-sm text-emerald-300">
        {busy === "load" || busy === "compare" ? "正在读取远端文件…" : notice}
      </p>
      <div className="editor-actions mt-4 flex flex-wrap justify-end gap-2">
        {changed && (
          <button
            className="button-secondary mr-auto"
            disabled={!!busy}
            onClick={useCurrentBase}
          >
            保留草稿，更新基准
          </button>
        )}
        <button
          className="button-secondary"
          onClick={load}
          disabled={!!busy || !sessionId}
        >
          重新加载
        </button>
        <button className="button-primary" disabled={!canSave} onClick={save}>
          {busy === "save" ? "保存中…" : "保存 (Ctrl+S)"}
        </button>
      </div>
    </Modal>
  );
}
