import { useState } from "react";
import { Modal } from "../components/Modal";
import { pasteTooLarge, pasteSizeWarning } from "./paste";

export function TerminalTextInput({
  target,
  paused,
  onInsert,
  onClose,
}: {
  target: string;
  paused: boolean;
  onInsert(text: string): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState("");
  const [composing, setComposing] = useState(false);
  const tooLarge = pasteTooLarge(draft);
  const invalid = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(draft);
  return (
    <Modal labelledBy="terminal-text-title" onClose={onClose}>
      <div className="modal-heading">
        <div className="min-w-0">
          <h2 id="terminal-text-title">中文输入</h2>
          <p className="break-all">{target}</p>
        </div>
      </div>
      <textarea
        aria-label="待插入文本"
        aria-describedby="terminal-text-help"
        className="w-full resize-y rounded-lg border border-slate-600 bg-[var(--surface-base)] p-3 text-sm leading-6"
        placeholder="在这里输入单行文字…"
        rows={3}
        data-autofocus
        autoCapitalize="off"
        spellCheck={false}
        autoComplete="off"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      <p
        id="terminal-text-help"
        role="status"
        className={`mb-4 mt-2 text-xs leading-5 ${paused || invalid || tooLarge ? "text-amber-300" : "text-slate-400"}`}
      >
        {paused
          ? "终端暂不可用，恢复后请核对目标再插入。"
          : tooLarge
            ? pasteSizeWarning
            : invalid
              ? "仅支持单行文字，请去掉换行或控制字符。"
              : "选字后点击插入。只发送文字，不会自动按回车。"}
      </p>
      <div className="modal-actions">
        <button className="button-secondary" onClick={onClose}>
          取消
        </button>
        <button
          className="button-primary"
          disabled={paused || composing || tooLarge || invalid || !draft}
          onClick={() => onInsert(draft)}
        >
          插入终端
        </button>
      </div>
    </Modal>
  );
}
