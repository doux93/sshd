const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./ui-helper.cjs");

function setup() {
  const f = fixture();
  const { watchDisconnects } = f.load("src/workspace/useAutoResume.ts");
  const { useAppStore: store } = f.load("src/store.ts");
  const { api, ApiError } = f.load("src/api/client.ts");
  const old = { id: "a", recoveryId: "r", label: "test", state: "active" };
  const other = { id: "b", state: "active" };
  const recovered = { ...old, id: "new" };
  const recoveries = [{ id: "r" }];
  store.setState({
    sessions: [old, other],
    openIds: ["a", "b"],
    activeId: "b",
    recoveries,
  });
  api.listSessions = async () => [other, recovered];
  api.listRecovery = async () => recoveries;
  let finish;
  const finished = new Promise((resolve) => {
    finish = resolve;
  });
  const watcher = watchDisconnects(
    (n) => {
      if (!n) finish();
    },
    [1, 1, 1],
  );
  return { api, ApiError, store, recovered, watcher, finished, f };
}

test(
  "network retries replace only the disconnected tab and never steal focus",
  { timeout: 3000 },
  async () => {
    const { api, ApiError, store, recovered, watcher, finished } = setup();
    let calls = 0;
    api.resumeRecovery = async (id, accepts, opts) => {
      assert.equal(id, "r");
      assert.equal(Object.keys(accepts).length, 0);
      assert.equal(opts.previousId, "a");
      if (++calls < 3)
        throw Object.assign(new ApiError(502, "offline"), { code: "network" });
      return recovered;
    };
    store.getState().markClosed("a");
    await finished;
    assert.equal(calls, 3);
    assert.deepEqual([...store.getState().openIds], ["new", "b"]);
    assert.equal(store.getState().activeId, "b");
    watcher.stop();
  },
);

test(
  "stop at host-key prompts or authentication errors and bound network retries",
  { timeout: 3000 },
  async () => {
    for (const [status, code, want] of [
      [409, "hostKey", 1],
      [502, "authentication", 1],
      [502, "timeout", 3],
    ]) {
      const { api, ApiError, store, watcher, finished } = setup();
      let calls = 0;
      api.resumeRecovery = async () => {
        calls++;
        throw Object.assign(new ApiError(status, "failed"), { code });
      };
      store.getState().markClosed("a");
      await finished;
      assert.equal(calls, want);
      assert.match(store.getState().error, /手动恢复/);
      watcher.stop();
    }
  },
);

test("normal shells, removed sessions, closed views and cancellation do not trigger automatic resume", async () => {
  for (const event of ["removed", "closed", "cancel"]) {
    const { api, store, watcher } = setup();
    let calls = 0;
    api.resumeRecovery = async () => {
      calls++;
    };
    store.getState().markClosed("b");
    store.getState().markClosed("a");
    if (event === "closed") store.getState().closeView("a");
    if (event === "removed") store.setState({ sessions: [] });
    if (event === "cancel") watcher.cancelAll();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls, 0);
    watcher.stop();
  }
});

test(
  "offline waiting preserves retry budget and respects cancellation",
  { timeout: 3000 },
  async () => {
    for (const cancel of [true, false]) {
      const { api, store, recovered, watcher, finished, f } = setup();
      const events = new EventTarget();
      f.ctx.window.addEventListener = events.addEventListener.bind(events);
      f.ctx.navigator.onLine = false;
      let calls = 0;
      api.resumeRecovery = async () => {
        calls++;
        return recovered;
      };
      store.getState().markClosed("a");
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(calls, 0);
      if (cancel) watcher.cancelAll();
      f.ctx.navigator.onLine = true;
      events.dispatchEvent(new Event("online"));
      await finished;
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(calls, cancel ? 0 : 1);
      watcher.stop();
    }
  },
);

test("workspace honors previous order, rejects unknown identities and restores focus after a partial failure", async () => {
  const f = fixture(
    new Map([
      [
        "sshx.tmuxWorkspace",
        JSON.stringify({ ordered: ["b", "gone", "c", "b", "a"], active: "b" }),
      ],
    ]),
  );
  const { planWorkspace, restoreSelected } = f.load(
    "src/workspace/WorkspaceRestore.tsx",
  );
  const { api } = f.load("src/api/client.ts");
  const { useAppStore: store } = f.load("src/store.ts");
  const plan = planWorkspace([
    { id: "a" },
    { id: "b" },
    { id: "c" },
    { id: "other" },
  ]);
  assert.deepEqual([...plan.ordered], ["b", "c", "a"]);
  const calls = [];
  api.resumeRecovery = async (id, accepts, opts) => {
    calls.push(id);
    assert.deepEqual(Object.keys(accepts), []);
    assert.ok(opts.signal);
    return {
      id: "s" + id,
      recoveryId: id === "c" ? "wrong" : id,
      state: "active",
    };
  };
  const controller = new AbortController();
  const opened = await restoreSelected(
    plan.rows.slice(0, 3),
    plan.active,
    controller.signal,
    () => {},
  );
  assert.deepEqual(calls, ["b", "c", "a"]);
  assert.deepEqual([...opened.keys()], ["b", "a"]);
  assert.deepEqual([...store.getState().openIds], ["sb", "sa"]);
  assert.equal(store.getState().activeId, "sb");
  controller.abort();
  await restoreSelected(plan.rows, plan.active, controller.signal, () => {});
  assert.equal(calls.length, 3);
});

test("late manual tmux resume respects switching and closing the original tab", async () => {
  for (const action of ["switch", "close", "stay"]) {
    const { api, store, recovered, watcher } = setup();
    watcher.stop();
    const old = { ...recovered, id: "a", state: "closed", nodeId: "host" };
    const other = { id: "b", state: "active" };
    api.listSessions = async () => [old, other];
    await store.getState().refresh();
    store.getState().setActive("b");
    store.getState().setActive("a");
    if (action !== "close") store.getState().pinView("a");
    let finish;
    api.resumeRecovery = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const pending = store.getState().reconnectClosedSession("a");
    if (action === "switch") store.getState().setActive("b");
    if (action === "close") store.getState().closeView("a");
    api.listSessions = async () => [other, recovered];
    finish(recovered);
    await pending;
    assert.equal(store.getState().activeId, action === "stay" ? "new" : "b");
    assert.deepEqual(
      [...store.getState().openIds],
      action === "close" ? ["b"] : ["new", "b"],
    );
    assert.deepEqual(
      [...store.getState().pinned],
      action === "close" ? [] : ["new"],
    );
  }
});
