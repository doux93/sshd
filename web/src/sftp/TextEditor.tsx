import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { Modal } from "../components/Modal";
import { useAppStore } from "../store";

export interface EditingFile {
  sessionId: string;
  target: string;
  recoveryId?: string;
  path: string;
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
  const [busy, setBusy] = useState<"load" | "save" | null>("load");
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
  const canSave = dirty && !busy && !!sessionId && bytes <= 512 * 1024;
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
      setNotice(
        result.backup
          ? `已保存，原文件备份到 ${result.backup}`
          : "已保存到远端",
      );
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      className="max-w-4xl"
      busy={busy === "save"}
      onClose={close}
    >
      <div className="modal-heading">
        <div className="min-w-0">
          <h2 id="editor-title">编辑远端文件{dirty ? " · 未保存" : ""}</h2>
          <p className="break-all font-mono">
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
        <textarea
          aria-label="文件内容"
          data-autofocus
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          className="h-[50dvh] w-full rounded-lg border border-slate-700 bg-[var(--surface-base)] p-3 font-mono text-sm leading-6"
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
      )}
      <div className="my-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
        <span>
          UTF-8 · {crlf ? "CRLF" : "LF"} · {bytes} / 524288 字节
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
          连接已断开，草稿仅保留在本页，请先复制修改内容。
        </p>
      )}
      {error && (
        <p role="alert" className="break-all text-sm text-rose-300">
          {error}
        </p>
      )}
      <p role="status" className="break-all text-sm text-emerald-300">
        {busy === "load" ? "正在读取远端文件…" : notice}
      </p>
      <div className="mt-4 flex justify-end gap-2">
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
