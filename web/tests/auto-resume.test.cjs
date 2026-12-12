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
  return { api, ApiError, store, recovered, watcher, finished };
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
