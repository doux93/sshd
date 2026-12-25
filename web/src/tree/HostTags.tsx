import { useState, useSyncExternalStore } from "react";
import { Modal } from "../components/Modal";
import { api, type NodeInfo } from "../api/client";
import { useAppStore } from "../store";
import { readPreference, writePreference } from "../workspace/preferences";

const palette = {
  rose: "生产",
  sky: "测试",
  emerald: "开发",
  amber: "预发",
  violet: "其他",
};
type Hue = keyof typeof palette;
type Tag = { text: string; color: Hue };
function loadTags() {
  const raw = readPreference<Record<string, Tag>>("hostTags", {});
  return Object.fromEntries(
    Object.entries(raw ?? {}).filter(
      ([, v]) =>
        typeof v?.text === "string" &&
        v.text.length <= 12 &&
        Object.hasOwn(palette, v.color),
    ),
  );
}
let tags = loadTags();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useHostTags() {
  return useSyncExternalStore(subscribe, () => tags);
}
export function HostTag({ id, compact }: { id?: string; compact?: boolean }) {
  const tag = useHostTags()[id ?? ""];
  return tag ? (
    <span
      className={`host-tag ${compact ? "compact" : ""}`}
      title={tag.text}
      data-hue={tag.color}
    >
      {tag.text}
    </span>
  ) : null;
}

export function HostManager({
  initial,
  onClose,
  onMove,
}: {
  initial: NodeInfo | null;
  onClose(): void;
  onMove(id: string): void;
}) {
  const nodes = useAppStore((s) => s.nodes);
  const current = tags[initial?.id ?? ""];
  const [checked, setChecked] = useState(new Set(initial ? [initial.id] : []));
  const [name, setName] = useState(current?.text ?? "");
  const [color, setColor] = useState<Hue>(current?.color ?? "sky");
  const [apply, setApply] = useState(false),
    [parent, setParent] = useState("-"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const hosts = nodes.filter(
    (n) =>
      n.kind === "connection" &&
      `${n.name} ${n.config.host} ${tags[n.id]?.text ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const folders = nodes.filter((n) => n.kind === "folder");
  function folderPath(n: NodeInfo) {
    let label = n.name,
      p = n.parentId;
    const seen = new Set<string>();
    while (p && !seen.has(p)) {
      seen.add(p);
      const item = folders.find((f) => f.id === p);
      if (!item) break;
      label = item.name + " / " + label;
      p = item.parentId;
    }
    return label;
  }
  async function save() {
    if (busy || !checked.size) return;
    setBusy(true);
    try {
      if (parent !== "-") {
        await api.moveConnections([...checked], parent);
        onMove(parent);
        setParent("-");
        await useAppStore.getState().refreshNodes();
      }
      if (apply) {
        const next = { ...tags };
        for (const id of checked) {
          if (name.trim()) next[id] = { text: name.trim(), color };
          else delete next[id];
        }
        if (!writePreference("hostTags", next)) {
          setError(
            (parent !== "-" ? "分组已更新。" : "") +
              "标签未保存，请检查浏览器存储权限和可用空间后重试。",
          );
          return;
        }
        tags = next;
        for (const fn of listeners) fn();
      }
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal labelledBy="organize" onClose={onClose} busy={busy}>
      <div className="modal-heading">
        <div>
          <h2 id="organize">整理主机</h2>
          <p>
            已选 {checked.size} 台 ·
            分组保存在工作台，彩色标签仅保存在当前浏览器。
          </p>
        </div>
      </div>
      <fieldset disabled={busy} className="space-y-3 text-sm">
        <input
          className="file-path"
          placeholder="搜索主机、地址或标签"
          aria-label="筛选待整理主机"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="host-picker">
          {hosts.map((n) => (
            <label key={n.id}>
              <input
                type="checkbox"
                checked={checked.has(n.id)}
                aria-label={`选择主机 ${n.name}`}
                onChange={(e) => {
                  const next = new Set(checked);
                  if (e.target.checked) next.add(n.id);
                  else next.delete(n.id);
                  setChecked(next);
                }}
              />
              <span className="min-w-0 truncate">
                {n.name}{" "}
                <small className="text-slate-400">
                  {n.config.user}@{n.config.host}
                </small>
              </span>
              <HostTag id={n.id} />
            </label>
          ))}
          {!hosts.length && <p className="p-2">没有匹配的主机</p>}
        </div>
        <label className="block">
          移动到
          <select
            className="file-path mt-1"
            value={parent}
            onChange={(e) => setParent(e.target.value)}
          >
            <option value="-">保留原分组</option>
            <option value="">根目录</option>
            {folders.map((n) => (
              <option key={n.id} value={n.id}>
                {folderPath(n)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(palette) as Hue[]).map((k) => (
            <button
              key={k}
              className="host-tag"
              data-hue={k}
              aria-pressed={apply && color === k}
              onClick={() => {
                setApply(true);
                setName(palette[k]);
                setColor(k);
              }}
            >
              {palette[k]}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            aria-label="标签名称"
            className="file-path"
            maxLength={12}
            placeholder="选颜色后可自定义标签"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setApply(true);
            }}
          />
          <button
            className="shrink-0 text-xs text-slate-400"
            onClick={() => {
              setName("");
              setApply(true);
            }}
          >
            移除标签
          </button>
        </div>
        {apply && (
          <p className="text-xs text-slate-400">
            {name.trim()
              ? `将标签设为「${name.trim()}」`
              : "将移除所选主机的标签"}
          </p>
        )}
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="button-secondary" onClick={onClose}>
            取消
          </button>
          <button
            className="button-primary"
            disabled={!checked.size || (!apply && parent === "-")}
            onClick={save}
          >
            应用更改
          </button>
        </div>
      </fieldset>
    </Modal>
  );
}
