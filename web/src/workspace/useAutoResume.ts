import { useEffect, useRef, useState } from "react";
import { api, ApiError, connectionError } from "../api/client";
import { useAppStore } from "../store";

// Only subscribe to transitions while the user has opted in. No initial
// scan: a closed tab found on startup may have been left closed on purpose.
export function watchDisconnects(
  update: (n: number) => void,
  delays = [1000, 3000, 8000],
) {
  const jobs = new Map<string, AbortController>();
  function cancel(id: string) {
    jobs.get(id)?.abort();
    jobs.delete(id);
  }
  function start(previousId: string, id: string, label: string) {
    const controller = new AbortController();
    const { signal } = controller;
    jobs.set(previousId, controller);
    function finish() {
      if (signal.aborted) return;
      cancel(previousId);
      update(jobs.size);
    }
    function schedule(index: number) {
      const timer = setTimeout(async () => {
        if (signal.aborted) return;
        // A sleeping Windows laptop often wakes up before the network does.
        // Do not count offline time as a failed SSH attempt.
        if (navigator.onLine === false) {
          window.addEventListener(
            "online",
            () => {
              if (!signal.aborted) schedule(index);
            },
            { once: true, signal },
          );
          return;
        }
        try {
          const result = await api.resumeRecovery(
            id,
            {},
            { previousId, signal },
          );
          if (signal.aborted) return;
          finish();
          const st = useAppStore.getState();
          st.replaceRecoveredView(previousId, result);
          void st.refresh().catch((e) => st.setError(String(e)));
        } catch (e) {
          if (signal.aborted) return;
          const transient =
            e instanceof TypeError ||
            (e instanceof ApiError &&
              e.status === 502 &&
              ["timeout", "refused", "dns", "network"].includes(e.code ?? ""));
          if (transient && index + 1 < delays.length) {
            schedule(index + 1);
            return;
          }
          finish();
          useAppStore
            .getState()
            .setError(
              `${label} 自动恢复已停止，请在会话库手动恢复。${connectionError(e)}`,
            );
        }
      }, delays[index]);
      signal.addEventListener("abort", () => clearTimeout(timer), {
        once: true,
      });
    }
    schedule(0);
  }
  const unsubscribe = useAppStore.subscribe((st, prev) => {
    if (
      st.sessions === prev.sessions &&
      st.openIds === prev.openIds &&
      st.recoveries === prev.recoveries
    )
      return;
    const count = jobs.size;
    for (const id of jobs.keys()) {
      const old = st.sessions.find((s) => s.id === id);
      if (
        !st.openIds.includes(id) ||
        !old ||
        !st.recoveries.some((r) => r.id === old.recoveryId)
      )
        cancel(id);
    }
    for (const s of st.sessions) {
      if (
        !s.recoveryId ||
        s.state !== "closed" ||
        jobs.has(s.id) ||
        !st.openIds.includes(s.id)
      )
        continue;
      if (
        !prev.sessions.some((p) => p.id === s.id && p.state === "active") ||
        !st.recoveries.some((r) => r.id === s.recoveryId)
      )
        continue;
      start(s.id, s.recoveryId, s.label);
    }
    if (count !== jobs.size) update(jobs.size);
  });
  const cancelAll = () => {
    for (const id of jobs.keys()) cancel(id);
    update(0);
  };
  return {
    cancelAll,
    stop() {
      unsubscribe();
      cancelAll();
    },
  };
}

export function useAutoResume(enabled: boolean) {
  const [pending, setPending] = useState(0);
  const [offline, setOffline] = useState(navigator.onLine === false);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  const cancel = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) return;
    const watcher = watchDisconnects(setPending);
    cancel.current = watcher.cancelAll;
    return watcher.stop;
  }, [enabled]);
  return { pending, offline, cancel: () => cancel.current() };
}
