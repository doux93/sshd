// xterm.js wrapper bound to one session via the shared WebSocket.
// Mount = attach (server replays the ring buffer), unmount = detach
// (the server-side session keeps running).
import {
  forwardRef,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { SearchAddon } from "@xterm/addon-search";
import { TerminalTextInput } from "./TerminalTextInput";
import { TerminalSearch } from "./TerminalSearch";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { pasteSizeWarning, pasteTooLarge } from "./paste";
import { maxInputBytes, wsClient, type SizeMode } from "../ws/protocol";
import { Modal } from "../components/Modal";
import { useAppStore } from "../store";
import {
  fontSize,
  adjustFontSize,
  resetFontSize,
  onFontSize,
} from "./fontSize";
import { api, type CommandSuggestion } from "../api/client";
import { useTheme, terminalTheme } from "../workspace/theme";
import { useContextMenu } from "../ContextMenu";
import { CtrlKBar } from "../ai/CtrlKBar";
import { matchesCommandShortcut } from "../ai/shortcut";

const encoder = new TextEncoder();

function isCopyShortcut(e: KeyboardEvent) {
  return (
    !e.isComposing &&
    e.ctrlKey &&
    e.shiftKey &&
    !e.altKey &&
    !e.metaKey &&
    e.code === "KeyC"
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    useAppStore.getState().setError("无法复制，请检查剪贴板权限。");
  }
}

export interface TerminalActions {
  textInput(): void;
  search(): void;
  assistant(): void;
}

export const TerminalView = forwardRef<
  TerminalActions,
  {
    sessionId: string;
    nodeId?: string;
    readOnly?: boolean;
    focusOnMount?: boolean;
    sizeMode?: SizeMode;
  }
>(function TerminalView(
  {
    sessionId,
    sizeMode,
    nodeId,
    readOnly: requestedReadOnly = false,
    focusOnMount = true,
  },
  ref,
) {
  const theme = useTheme();
  const menu = useContextMenu();
  const termRef = useRef<Terminal | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [searchRequest, setSearchRequest] = useState(0);
  const searchOpen = searchRequest > 0;
  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState({
    resultIndex: -1,
    resultCount: 0,
  });
  function openSearch() {
    const selection = termRef.current?.getSelection();
    if (selection) setQuery(selection);
    setSearchRequest((n) => n + 1);
  }
  function closeSearch() {
    setSearchRequest(0);
    setQuery("");
    searchRef.current?.clearDecorations();
    termRef.current?.focus();
  }
  function find(previous = false, incremental = false) {
    const addon = searchRef.current;
    if (!addon) return;
    if (!query) {
      addon.clearDecorations();
      setSearchResult({ resultIndex: -1, resultCount: 0 });
      return;
    }
    const options = {
      incremental,
      decorations: {
        matchBackground: theme === "light" ? "#fef3c7" : "#614a1c",
        matchBorder: "#b98b13",
        matchOverviewRuler: "#d97706",
        activeMatchBackground: theme === "light" ? "#bae6fd" : "#155e75",
        activeMatchBorder: "#0284c7",
        activeMatchColorOverviewRuler: "#0284c7",
      },
    };
    if (previous) addon.findPrevious(query, options);
    else addon.findNext(query, options);
  }
  useEffect(() => {
    if (searchOpen) find(false, true);
  }, [query, searchOpen, theme]);
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = terminalTheme(theme);
  }, [theme]);
  const viewRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef(0);
  const focusRequest = useAppStore((st) => st.terminalFocusRequest);
  useEffect(() => {
    // Focusing the search box also activates its split pane. Do not redirect
    // the very next keystroke into the shell.
    const active = document.activeElement;
    if (
      viewRef.current?.contains(active) &&
      active?.matches(
        "input, textarea:not(.xterm-helper-textarea), [contenteditable=true]",
      )
    )
      return;
    if (
      focusOnMount &&
      !requestedReadOnly &&
      !termRef.current?.options.disableStdin
    )
      termRef.current?.focus();
  }, [focusOnMount, requestedReadOnly, focusRequest]);
  const containerRef = useRef<HTMLDivElement>(null);
  const mode = sizeMode ?? "negotiate";
  const readOnly = requestedReadOnly || mode === "passive";
  const target = useAppStore(
    (st) => st.sessions.find((s) => s.id === sessionId)?.target ?? "",
  );

  const inputGeneration = useRef(0);
  const [inputPaused, setInputPaused] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  function openTextInput() {
    if (!readOnly) setTextOpen(true);
  }
  function restoreTerminalFocus() {
    const term = termRef.current;
    requestAnimationFrame(() => {
      if (
        term &&
        termRef.current === term &&
        !term.options.disableStdin &&
        useAppStore.getState().activeId === sessionId &&
        !document.querySelector("dialog[open], [role=menu]") &&
        !document.activeElement?.matches(
          "input, textarea, [contenteditable=true]",
        )
      )
        term.focus();
    });
  }
  function closeTextInput() {
    setTextOpen(false);
    restoreTerminalFocus();
  }
  function insertText(text: string) {
    const term = termRef.current;
    const st = useAppStore.getState();
    if (
      !term ||
      readOnly ||
      inputPaused ||
      !wsClient.canSendInput(channelRef.current) ||
      term.options.disableStdin ||
      st.activeId !== sessionId ||
      !st.sessions.some((s) => s.id === sessionId && s.state === "active")
    )
      return;
    // Respect bracketed paste in TUIs. Never append Enter.
    term.paste(text);
    closeTextInput();
  }
  const [paste, setPaste] = useState<{ id: string; text: string } | null>(null);
  // Handle browser and context-menu paste identically. A single line can
  // still send control keys to the shell, even without a trailing newline.
  function interceptPaste(text: string) {
    const st = useAppStore.getState();
    if (pasteTooLarge(text)) {
      st.setError(pasteSizeWarning);
    } else if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text)) {
      st.setError("粘贴内容含控制字符，已阻止发送。请先清理文本或上传文件。");
    } else if (/[\t\r\n\u2028\u2029]/u.test(text)) {
      setPaste({ id: sessionId, text: text.replace(/\r\n?/g, "\n") });
    } else {
      return false;
    }
    return true;
  }
  function finishPaste(send: boolean) {
    setPaste(null);
    const st = useAppStore.getState();
    if (
      send &&
      paste?.id === sessionId &&
      !readOnly &&
      !termRef.current?.options.disableStdin &&
      st.activeId === sessionId &&
      st.sessions.some((s) => s.id === sessionId && s.state === "active")
    ) {
      termRef.current?.paste(paste.text);
    }
    termRef.current?.focus();
  }

  const [ctrlkOpen, setCtrlkOpen] = useState(false);
  const [ctrlkLoading, setCtrlkLoading] = useState(false);
  const [ctrlkError, setCtrlkError] = useState("");
  const [suggestion, setSuggestion] = useState<CommandSuggestion | null>(null);
  const requestGeneration = useRef(0);

  function openAssistant() {
    if (readOnly || !nodeId) return;
    setSuggestion(null);
    setCtrlkError("");
    setCtrlkOpen(true);
  }
  useImperativeHandle(ref, () => ({
    textInput: openTextInput,
    search: openSearch,
    assistant: openAssistant,
  }));
  const closeCtrlK = () => {
    requestGeneration.current++;
    setCtrlkLoading(false);
    setCtrlkOpen(false);
    restoreTerminalFocus();
  };
  useEffect(
    () => () => {
      requestGeneration.current++;
    },
    [sessionId],
  );
  const runCtrlK = async (prompt: string, includeContext: boolean) => {
    if (readOnly) return;
    if (!nodeId) {
      setCtrlkError("当前会话没有关联节点，无法生成命令");
      return;
    }
    const generation = ++requestGeneration.current;
    setCtrlkLoading(true);
    setCtrlkError("");
    setSuggestion(null);
    try {
      const result = await api.ctrlk(prompt, nodeId, sessionId, includeContext);
      const { command } = result;
      if (generation !== requestGeneration.current) return;
      if (!command || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(command))
        throw new Error("生成结果包含换行或控制字符，请重试");
      setSuggestion(result);
    } catch (e) {
      if (generation === requestGeneration.current)
        setCtrlkError(e instanceof Error ? e.message : String(e));
    } finally {
      if (generation === requestGeneration.current) setCtrlkLoading(false);
    }
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: !readOnly,
      rightClickSelectsWord: mode !== "passive",
      disableStdin: readOnly,
      allowProposedApi: true,
      fontSize: fontSize(),
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      scrollback: 10_000,
      theme: terminalTheme(theme),
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    searchRef.current = search;
    const searchResults = search.onDidChangeResults(setSearchResult);
    term.loadAddon(new WebLinksAddon());
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    // Intercept paste before xterm consumes it, including a trailing Enter.
    const invalidateClipboard = () => {
      inputGeneration.current++;
    };
    const previewPaste = (e: ClipboardEvent) => {
      invalidateClipboard();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!term.options.disableStdin && !interceptPaste(text)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    container.addEventListener("paste", previewPaste, true);
    term.open(container);
    const input = term.textarea!;
    // A late clipboard permission response must not overwrite newer input
    // or cross a focus change, even if the user returns to this pane.
    const invalidateOn = ["blur", "keydown", "compositionstart", "input"];
    for (const event of invalidateOn)
      input.addEventListener(event, invalidateClipboard, true);
    // A candidate key can lack both isComposing and the Process keyCode.
    // Track the native composition lifetime on its own input so the window
    // shortcut handler and xterm agree, even in a split workspace.
    const startComposition = () => {
      input.dataset.imeActive = "true";
    };
    const endComposition = () => {
      delete input.dataset.imeActive;
    };
    input.addEventListener("compositionstart", startComposition, true);
    input.addEventListener("compositionend", endComposition, true);
    input.addEventListener("blur", endComposition, true);
    // Alt+Tab may leave document.activeElement unchanged.
    window.addEventListener("blur", invalidateClipboard);
    document.addEventListener("visibilitychange", invalidateClipboard);
    // Until the first cursor move xterm parks its input offscreen. Keep
    // a usable IME anchor even on the continuation cell of a wide glyph.
    input.style.left = "0px";
    input.style.top = "0px";
    input.style.minWidth = "1px";
    input.style.minHeight = "1px";
    input.readOnly = readOnly;
    setInputPaused(false);
    let suspended = false;
    const suspend = () => {
      if (suspended || readOnly) return;
      suspended = true;
      inputGeneration.current++;
      setPaste(null);
      // Blurring can commit pending IME text. Block xterm output first and
      // keep the native textarea read-only until this channel is attached.
      term.options.disableStdin = true;
      term.blur();
      input.value = "";
      input.readOnly = true;
      setInputPaused(true);
    };
    // Passive/mobile viewers favor reliable text rendering over GPU throughput.
    // WebGL can render blank at high DPR even after replay bytes have arrived.
    if (mode !== "passive") {
      let webgl: WebglAddon | undefined;
      try {
        webgl = new WebglAddon();
        const addon = webgl;
        addon.onContextLoss(() => addon.dispose());
        term.loadAddon(addon);
      } catch {
        webgl?.dispose(); // Retain xterm's DOM renderer when WebGL is unavailable.
      }
    }
    // A passive client renders at whatever geometry the PTY already has, so
    // it must not fit to its own container — it waits for the server's size.
    if (mode === "negotiate") fit.fit();

    const channelId = wsClient.attach(
      sessionId,
      term.cols,
      term.rows,
      {
        onData: (data) => term.write(data),
        onSuspend: suspend,
        onReset: () => {
          term.write("\x1bc");
          if (!suspended) return;
          suspended = false;
          // Clicking a disconnected terminal may have focused its read-only
          // textarea. Re-enter it as an editable field for the Windows IME.
          term.blur();
          input.readOnly = false;
          term.options.disableStdin = false;
          setInputPaused(false);
          if (
            document.activeElement === document.body &&
            !document.querySelector("dialog[open], [role=menu]") &&
            useAppStore.getState().activeId === sessionId
          )
            term.focus();
        },
        onClosed: () => {
          suspend();
          // Only mark the tab "closed" — don't write "[会话已结束]" into
          // the terminal. The closed tab shows a grey dot + tab text;
          // writing red text into the terminal leaves it visible after a
          // later reattach (or a new terminal mounted for this tab).
          useAppStore.getState().markClosed(sessionId);
        },
        onSize: (cols, rows) => {
          // Server-authoritative: another client may hold the PTY smaller
          // than this viewport. Rendering at our own size would misplace
          // every wrapped line.
          if (
            cols > 0 &&
            rows > 0 &&
            (cols !== term.cols || rows !== term.rows)
          ) {
            term.resize(cols, rows);
          }
        },
      },
      mode,
      readOnly,
    );

    channelRef.current = channelId;
    const onData = term.onData((s) => {
      if (readOnly) return;
      const bytes = encoder.encode(s);
      if (bytes.length > maxInputBytes) {
        useAppStore.getState().setError(pasteSizeWarning);
        return;
      }
      wsClient.sendInput(channelId, bytes);
    });
    const onBinary = term.onBinary((s) => {
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
      if (!readOnly) wsClient.sendInput(channelId, bytes);
    });

    // Passive clients keep the PTY geometry and let the container scroll,
    // so there is nothing to observe.
    const ro =
      mode === "negotiate"
        ? new ResizeObserver(() => {
            fit.fit();
            wsClient.resize(channelId, term.cols, term.rows);
          })
        : null;
    ro?.observe(container);

    // Font size is a device preference shared by every open terminal, so a
    // change here reflows this one too even if it was made in another tab.
    const refit = () => {
      if (mode !== "negotiate") return;
      fit.fit();
      wsClient.resize(channelId, term.cols, term.rows);
    };
    const unsubFont = onFontSize((size) => {
      term.options.fontSize = size;
      refit();
    });
    // Ctrl+= / Ctrl+- / Ctrl+0, intercepted before the bytes reach the shell.
    // preventDefault also stops the browser's own zoom on the same chord.
    term.attachCustomKeyEventHandler((e) => {
      // Candidate selection may arrive as an ordinary arrow, space or Enter
      // with isComposing=true. xterm 5.5 only checks keyCode, and would flush
      // the preedit as terminal input. Let the browser handle the key instead.
      if (e.isComposing || input.dataset.imeActive) return false;
      // A legacy Process key outside composition still needs xterm's normal
      // handling for punctuation, but must never trigger a shortcut.
      if (e.keyCode === 229) return true;
      if (e.type === "keydown" && isCopyShortcut(e)) {
        e.preventDefault();
        const selection = term.getSelection();
        if (selection && !e.repeat) void copyText(selection);
        return false;
      }
      if (
        e.type === "keydown" &&
        e.ctrlKey &&
        e.shiftKey &&
        !e.altKey &&
        !e.metaKey &&
        e.code === "KeyF"
      ) {
        e.preventDefault();
        if (!e.repeat) openSearch();
        return false;
      }
      if (matchesCommandShortcut(e)) {
        e.preventDefault();
        if (!e.repeat) openAssistant();
        return false;
      }
      if (e.type !== "keydown" || !e.ctrlKey || e.altKey || e.metaKey)
        return true;
      switch (e.code) {
        case "Equal":
          e.preventDefault();
          adjustFontSize(1);
          return false;
        case "Minus":
          e.preventDefault();
          adjustFontSize(-1);
          return false;
        case "Digit0":
          e.preventDefault();
          resetFontSize();
          return false;
        default:
          return true;
      }
    });

    if (
      !readOnly &&
      focusOnMount &&
      !suspended &&
      !document.activeElement?.matches(
        "input, textarea:not(.xterm-helper-textarea), [contenteditable=true]",
      ) &&
      !document.querySelector("dialog[open], [role=menu]")
    )
      term.focus();

    return () => {
      inputGeneration.current++;
      for (const event of invalidateOn)
        input.removeEventListener(event, invalidateClipboard, true);
      input.removeEventListener("compositionstart", startComposition, true);
      input.removeEventListener("compositionend", endComposition, true);
      input.removeEventListener("blur", endComposition, true);
      window.removeEventListener("blur", invalidateClipboard);
      document.removeEventListener("visibilitychange", invalidateClipboard);
      container.removeEventListener("paste", previewPaste, true);
      ro?.disconnect();
      unsubFont();
      onData.dispose();
      onBinary.dispose();
      channelRef.current = 0;
      wsClient.detach(channelId);
      searchResults.dispose();
      searchRef.current = null;
      termRef.current = null;
      term.dispose();
    };
  }, [sessionId, mode, readOnly]);

  function showTerminalMenu(e: ReactMouseEvent, autoWord: boolean) {
    if (mode === "passive" || e.shiftKey) return;
    const term = termRef.current;
    if (!term) return;
    // On bubble xterm has already highlighted the word under the pointer.
    const selection = term.getSelection();
    useAppStore.getState().setActive(sessionId);
    menu.show(
      e,
      [
        {
          label: "复制选中内容",
          hint:
            (autoWord || !selection) && term.modes.mouseTrackingMode !== "none"
              ? "按住 Shift 拖选"
              : selection
                ? "Ctrl+Shift+C"
                : "先拖选文字",
          matchesShortcut: isCopyShortcut,
          disabled: !selection,
          onClick: () => {
            void copyText(selection);
            term.focus();
          },
        },
        {
          label: "粘贴",
          disabled: readOnly || inputPaused,
          onClick: async () => {
            // The menu has now restored focus to its originating terminal.
            const generation = ++inputGeneration.current;
            const stillHere = () =>
              generation === inputGeneration.current &&
              termRef.current === term &&
              document.activeElement === term.textarea &&
              !term.options.disableStdin &&
              useAppStore.getState().activeId === sessionId;
            try {
              const text = await navigator.clipboard.readText();
              const state = useAppStore.getState();
              if (
                !text ||
                !stillHere() ||
                !state.sessions.some(
                  (s) => s.id === sessionId && s.state === "active",
                )
              )
                return;
              if (!interceptPaste(text)) {
                term.focus();
                term.paste(text);
              }
            } catch {
              if (!stillHere()) return;
              useAppStore
                .getState()
                .setError("无法读取剪贴板，请用 Ctrl+V 粘贴。");
            }
          },
        },
        {
          label: "全选终端内容",
          onClick: () => {
            term.focus();
            term.selectAll();
          },
        },
        { label: "搜索终端", onClick: openSearch },
        {
          label: "中文输入",
          disabled: readOnly,
          onClick: openTextInput,
        },
        {
          label: "恢复键盘输入",
          disabled: readOnly || inputPaused,
          onClick: () => {
            if (termRef.current !== term || term.options.disableStdin) return;
            term.blur();
            term.focus();
          },
        },
        {
          label: "复制连接地址",
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(target);
            } catch {
              useAppStore.getState().setError("无法复制连接地址。");
            }
          },
        },
      ],
      autoWord && selection ? () => term.clearSelection() : undefined,
    );
  }

  return (
    <div ref={viewRef} className="relative h-full w-full">
      {menu.node}
      {inputPaused && !readOnly && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-2 right-2 z-10 rounded-md bg-[var(--surface-panel)] px-3 py-1.5 text-xs text-amber-300 shadow"
        >
          终端重连中，输入已暂停
        </div>
      )}
      {textOpen && (
        <TerminalTextInput
          target={target}
          paused={inputPaused || readOnly || !focusOnMount}
          onInsert={insertText}
          onClose={closeTextInput}
        />
      )}
      {paste && paste.id === sessionId && (
        <Modal
          kind="alertdialog"
          labelledBy="paste-title"
          onClose={() => finishPaste(false)}
        >
          <div className="modal-heading">
            <div>
              <h2 id="paste-title">
                {/[\n\u2028\u2029]/u.test(paste.text)
                  ? "确认多行粘贴"
                  : "确认粘贴制表符"}
              </h2>
              <p className="break-all">
                {target} · {paste.text.split(/[\n\u2028\u2029]/u).length} 行
              </p>
            </div>
          </div>
          <p className="mb-3 text-sm text-amber-300">
            {/[\n\u2028\u2029]/u.test(paste.text) && "换行可能立即执行命令。"}
            {paste.text.includes("\t") && "制表符（⇥）可能触发补全。"}
            请核对目标和内容。
          </p>
          <pre className="max-h-[38dvh] overflow-auto rounded-lg border border-slate-700 bg-[var(--surface-base)] p-3 font-mono text-sm leading-6 whitespace-pre-wrap break-all">
            {paste.text
              .replace(/\t/g, "⇥")
              .replace(/[\n\u2028\u2029]/gu, "↵\n")}
          </pre>
          <div className="modal-actions">
            <button
              data-autofocus
              className="button-secondary"
              onClick={() => finishPaste(false)}
            >
              取消
            </button>
            <button
              className="button-primary"
              onClick={() => finishPaste(true)}
            >
              确认粘贴
            </button>
          </div>
        </Modal>
      )}
      {searchOpen && (
        <TerminalSearch
          focusRequest={searchRequest}
          query={query}
          onQuery={setQuery}
          result={searchResult}
          onFind={find}
          onClose={closeSearch}
        />
      )}
      {ctrlkOpen && (
        <CtrlKBar
          loading={ctrlkLoading}
          error={ctrlkError}
          onSubmit={runCtrlK}
          onClose={closeCtrlK}
          suggestion={suggestion}
          target={target}
        />
      )}
      <div
        ref={containerRef}
        onMouseDownCapture={(e) => {
          // Reporting a right button press to the PTY clears xterm's selection
          // before Windows dispatches contextmenu. Reserve it for our menu.
          if (mode === "passive" || e.button !== 2 || e.shiftKey) return;
          e.preventDefault();
          e.stopPropagation();
          termRef.current?.focus();
        }}
        onMouseMoveCapture={(e) => {
          // All-motion tracking also reports unpressed movement to the PTY.
          const term = termRef.current;
          if (
            mode !== "passive" &&
            !e.buttons &&
            term?.modes.mouseTrackingMode === "any" &&
            (e.shiftKey || term.hasSelection())
          )
            e.stopPropagation();
        }}
        onContextMenuCapture={(e) => {
          // Keep an explicit selection, even if the pointer is outside it.
          if (termRef.current?.hasSelection() || (!e.clientX && !e.clientY))
            showTerminalMenu(e, false);
        }}
        onContextMenu={(e) => showTerminalMenu(e, true)}
        className={
          mode === "passive" ? "h-full w-full overflow-auto" : "h-full w-full"
        }
      />
    </div>
  );
});
