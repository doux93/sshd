import { useEffect, useRef, useState } from "react";
import { api, getMode, type SessionInfo } from "../api/client";
import type { ConnectionStatus } from "../ws/protocol";
import { Modal } from "../components/Modal";
import { Icon } from "../components/Icon";
import { readPreference, writePreference } from "./preferences";
import {
  adjustFontSize,
  resetFontSize,
  fontSize,
  onFontSize,
} from "../terminal/fontSize";

declare const __SSHX_VERSION__: string;
const uiVersion = __SSHX_VERSION__;
const densities = ["紧凑", "标准", "宽松"];
export function WorkbenchStatus({
  active,
  status,
  pending,
  offline,
}: {
  active?: SessionInfo;
  status: ConnectionStatus;
  pending: number;
  offline: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(fontSize);
  const [density, setDensity] = useState(() => {
    const n = readPreference<number>("density", 1);
    return [0, 1, 2].includes(n) ? n : 1;
  });
  const [info, setInfo] = useState<{ version: string; ms: number } | null>(
    null,
  );
  const [now, setNow] = useState(Date.now);
  const last = useRef(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [update, setUpdate] = useState("");
  async function checkUpdate() {
    setChecking(true);
    try {
      const result = await api.checkUpdate();
      setUpdate(
        result.newer
          ? `发现 ${result.newer}，请从发布页下载，备份后再升级。`
          : "目前没有更新的版本。",
      );
    } catch (e) {
      setUpdate(e instanceof Error ? e.message : "检查失败，请打开发布页。");
    } finally {
      setChecking(false);
    }
  }
  const [message, setMessage] = useState("");
  useEffect(() => onFontSize(setSize), []);
  useEffect(() => {
    document.documentElement.dataset.density = String(density);
    writePreference("density", density);
  }, [density]);
  async function probe() {
    const start = performance.now();
    last.current = start;
    setBusy(true);
    setMessage("");
    try {
      const { version } = await api.version();
      if (last.current === start)
        setInfo({ version, ms: Math.round(performance.now() - start) });
    } catch {
      if (last.current === start) {
        setInfo(null);
        setMessage("工作台版本信息暂不可用，请检查程序是否在运行。");
      }
    } finally {
      if (last.current === start) setBusy(false);
    }
  }
  useEffect(() => {
    if (status === "connected") void probe();
  }, [status]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    const check = () => {
      if (status === "connected" && performance.now() - last.current > 30000)
        void probe();
    };
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [status]);
  const mismatch =
    !!info?.version && info.version !== "dev" && info.version !== uiVersion;
  const mins = active
    ? Math.max(0, Math.floor((now - Date.parse(active.createdAt)) / 60000))
    : 0;
  const duration =
    mins < 1
      ? "不到 1 分钟"
      : mins < 60
        ? mins + " 分钟"
        : `${Math.floor(mins / 60)} 小时 ${mins % 60} 分钟`;
  const link =
    status === "connected"
      ? "工作台在线"
      : status === "reconnecting"
        ? "正在重连工作台"
        : "工作台未连接";
  const reason = active?.endReason
    ? {
        network: "SSH 网络连接中断",
        timeout: "SSH 读取超时",
        eof: "SSH 输出流已结束，可能是远端退出或网络中断",
        stream: "SSH 数据流读取失败",
      }[active.endReason]
    : "SSH 通道已关闭";
  const detail = offline
    ? "浏览器报告离线，等待网络恢复"
    : status !== "connected"
      ? "浏览器与工作台连接中断，请检查服务是否仍在运行。"
      : pending
        ? `正在尝试恢复 ${pending} 个保活终端`
        : active?.state === "closed"
          ? reason + "。请在会话库重新连接或测试主机。"
          : active
            ? "SSH 会话在线"
            : "当前未选中终端";
  const latency = info && status === "connected" ? info.ms + " ms" : "—";
  function exportReport() {
    const report = {
      time: new Date().toISOString(),
      uiVersion,
      service: info?.version ?? null,
      mode: getMode(),
      workbench: status,
      browserOffline: offline,
      workbenchRoundTripMs: info?.ms ?? null,
      terminal: active?.state ?? "none",
      endReason: active?.endReason,
      tmux: !!active?.recoveryId,
      pending,
      viewport: [innerWidth, innerHeight],
      scale: devicePixelRatio,
    };
    const a = document.createElement("a");
    a.download = "sshx-diagnostics.json";
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    );
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return (
    <>
      <footer className="desk-status">
        <button
          onClick={() => setOpen(true)}
          aria-label="工作台诊断与显示设置"
          title="工作台诊断与显示设置"
        >
          <Icon name="pulse" size={15} />
          {mismatch ? (
            <strong className="text-amber-300">版本不一致</strong>
          ) : (
            `sshx ${uiVersion}`
          )}
        </button>
        {active && (
          <>
            <span className="status-target">{active.target}</span>
            <span>
              {active.recoveryId ? "tmux" : "SSH"} ·{" "}
              {active.state === "closed" ? "已断开" : duration}
            </span>
          </>
        )}
        <button
          className="ml-auto"
          title="浏览器到工作台的 HTTP 往返时间"
          onClick={() => {
            setOpen(true);
            void probe();
          }}
        >
          工作台 {latency}
        </button>
      </footer>
      {open && (
        <Modal labelledBy="desk-title" onClose={() => setOpen(false)}>
          <div className="modal-heading">
            <div>
              <h2 id="desk-title">工作台诊断与显示设置</h2>
              <p>{detail}</p>
            </div>
            <button
              className="icon-button"
              aria-label="关闭诊断"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" />
            </button>
          </div>
          <dl className="diagnostics">
            <dt>界面 / 程序</dt>
            <dd>
              {uiVersion} / {info?.version || "未知"}
            </dd>
            <dt>工作台连接</dt>
            <dd>{link}</dd>
            <dt>浏览器到工作台</dt>
            <dd>{latency}</dd>
            <dt>远程终端</dt>
            <dd>
              {!active
                ? "未选中"
                : active.state === "closed"
                  ? "已断开"
                  : `${active.recoveryId ? "tmux" : "SSH"} · ${duration}`}
            </dd>
          </dl>
          {mismatch && (
            <p role="alert" className="text-xs text-amber-300 my-2">
              请先保存草稿并等待传输完成，再按 Ctrl+Shift+R 重新加载页面。
            </p>
          )}
          {message && <p className="text-xs text-amber-300">{message}</p>}
          <div className="my-4 flex flex-wrap gap-2 text-xs">
            <button className="toolbar-button" disabled={busy} onClick={probe}>
              {busy ? "检查中…" : "重新检测"}
            </button>
            <button className="toolbar-button" onClick={exportReport}>
              下载脱敏报告
            </button>
            {getMode() === "local" && (
              <button
                className="toolbar-button"
                title="仅点击时访问 GitHub 获取版本号，不自动安装"
                onClick={checkUpdate}
                disabled={checking}
              >
                {checking ? "正在检查…" : "检查更新"}
              </button>
            )}
            <a
              className="toolbar-button"
              href="https://github.com/doux93/sshd/releases"
              target="_blank"
              rel="noreferrer"
            >
              发布页 ↗
            </a>
          </div>
          {update && (
            <p role="status" className="text-sm mb-2 text-sky-300">
              {update}
            </p>
          )}
          <p className="text-xs text-slate-400">
            报告仅含版本、连接状态、耗时和显示参数。工作台往返时间不代表 SSH
            主机延迟。
          </p>
          <div className="display-row">
            界面密度
            <div>
              {densities.map((d, i) => (
                <button
                  key={d}
                  aria-pressed={i === density}
                  className="toolbar-button"
                  onClick={() => setDensity(i)}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
          <div className="display-row">
            终端字号
            <div>
              <button
                aria-label="缩小字号"
                className="toolbar-button"
                onClick={() => adjustFontSize(-1)}
              >
                −
              </button>
              <button
                title="还原默认字号"
                className="toolbar-button"
                onClick={resetFontSize}
              >
                {size} px
              </button>
              <button
                className="toolbar-button"
                aria-label="放大字号"
                onClick={() => adjustFontSize(1)}
              >
                ＋
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
