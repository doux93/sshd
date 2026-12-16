const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./ui-helper.cjs");
const tick = () => new Promise(setImmediate);
const file = (name) => ({ name, size: 1024 });

test("uploads preserve the original target, queue sequentially and wait for server commit", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const calls = [];
  const q = new UploadQueue(
    (...args) =>
      new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
  );
  q.enqueue("session-a", "host-a", "/original", [file("one"), file("two")]);
  q.enqueue("session-b", "host-b", "/other", [file("three")]);
  assert.equal(calls.length, 1);
  calls[0].args[3](1024, 1024);
  assert.equal(q.getSnapshot()[0].status, "saving");
  assert.ok(q.getSnapshot()[0].file);
  calls[0].resolve();
  await tick();
  assert.equal(q.getSnapshot()[0].status, "completed");
  assert.equal(q.getSnapshot()[0].file, null);
  assert.equal(calls[1].args[0], "session-a");
  assert.equal(calls[1].args[1], "/original/two");
  calls[1].resolve();
  await tick();
  assert.equal(calls[2].args[0], "session-b");
  assert.equal(calls[2].args[1], "/other/three");
  calls[2].resolve();
  await tick();
  assert.ok(q.getSnapshot().every((j) => j.status === "completed"));
});

test("cancelling active and queued uploads stops requests and preserves files for retry", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const calls = [];
  const q = new UploadQueue(
    (...args) =>
      new Promise((resolve, reject) => {
        calls.push({ args, resolve, reject });
        args[4].addEventListener("abort", () => reject(Error("aborted")));
      }),
  );
  q.enqueue("a", "host", "/", [file("active"), file("queued")]);
  const [first, second] = q.getSnapshot();
  q.cancel(second.id);
  q.cancel(first.id);
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[4].aborted, true);
  assert.ok(q.getSnapshot().every((j) => j.status === "cancelled" && j.file));
  q.retry(second.id);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[1], "/queued");
  calls[1].resolve();
  await tick();
  q.clearFinished();
  assert.equal(q.getSnapshot().length, 0);
});

test("failed uploads retry the same file and clearing history keeps pending jobs", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const calls = [];
  const q = new UploadQueue(
    (...args) =>
      new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
  );
  q.enqueue("a", "host", "/safe", [file("retry")]);
  calls[0].reject(Error("connection lost"));
  await tick();
  const failed = q.getSnapshot()[0];
  assert.equal(failed.status, "failed");
  q.retry(failed.id);
  q.clearFinished();
  assert.equal(q.getSnapshot().length, 1);
  assert.equal(calls[1].args[2], calls[0].args[2]);
  calls[1].resolve();
  await tick();
  assert.equal(q.getSnapshot()[0].status, "completed");
});

test("saved command data rejects malformed and multiline entries", () => {
  const storage = new Map([
    [
      "sshx.commands",
      JSON.stringify([
        { id: "ok", name: "disk", command: "df -h" },
        { id: "newline", name: "bad", command: "pwd\nrm anything" },
        { id: "escape", name: "bad", command: "pwd\u001b[2J" },
        { id: "long", name: "bad", command: "a".repeat(4097) },
        { id: "broken", command: "pwd" },
        null,
      ]),
    ],
  ]);
  const { readCommands } = fixture(storage).load(
    "src/workspace/CommandLibrary.tsx",
  );
  const rows = readCommands();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].command, "df -h");
});

const nested = (path) => ({
  ...file(path.split("/").at(-1)),
  webkitRelativePath: path,
});
test("a folder never flattens or escapes its root, and new directories are created just once", async () => {
  const f = fixture();
  const { api } = f.load("src/api/client.ts");
  const { UploadQueue } = f.load("src/sftp/transfers.ts");
  const mkdir = [],
    uploads = [];
  api.mkdir = async (id, path) => mkdir.push(path);
  const q = new UploadQueue(async (id, path, file, cb, signal, createOnly) =>
    uploads.push([path, createOnly]),
  );
  const add = (names, folderName = "文件") =>
    q.enqueue("a", "host", "/safe", names.map(nested), { folderName });
  for (const path of [
    "dir/../a",
    "dir//a",
    "dir/./a",
    "dir/\\bad/a",
    "dir/a\u0000b",
    "/etc/a",
    "single",
  ])
    assert.throws(() => add([path]));
  assert.throws(() => add(["dir/a", "dir/a"]));
  assert.throws(() => add(["dir/a", "other/b"]));
  assert.throws(() => add(["dir/a"], "../escape"));
  assert.throws(() => add(Array(101).fill("dir/a")));
  assert.equal(q.getSnapshot().length, 0);
  add(["dir/sub/a", "dir/sub/中文 b"]);
  await tick();
  assert.deepEqual(mkdir, ["/safe/文件", "/safe/文件/sub"]);
  assert.deepEqual(uploads, [
    ["/safe/文件/sub/a", true],
    ["/safe/文件/sub/中文 b", true],
  ]);
  api.mkdir = async () => {
    throw Error("exists");
  };
  add(["dir/file", "dir/second"]);
  await tick();
  assert.equal(uploads.length, 2);
  assert.ok(
    q
      .getSnapshot()
      .slice(2)
      .every((j) => j.status === "failed"),
  );
});
test("pause between files and allow retry only with the matching recovered terminal", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const calls = [];
  const q = new UploadQueue(async (id, path) => {
    calls.push(id);
    if (id === "old") throw Error("disconnected");
  });
  q.enqueue("old", "target", "/", [file("first"), file("second")], {
    recoveryId: "r",
  });
  q.togglePause();
  await tick();
  assert.deepEqual(calls, ["old"]);
  const id = q.getSnapshot()[0].id;
  const session = {
    id: "new",
    target: "target",
    hasFiles: true,
    state: "active",
    recoveryId: "r",
  };
  for (const change of [
    { recoveryId: "other" },
    { target: "other" },
    { state: "closed" },
    { hasFiles: false },
  ]) {
    q.retry(id, { ...session, ...change });
    assert.equal(q.getSnapshot()[0].status, "failed");
  }
  q.togglePause();
  await tick();
  q.retry(id, session);
  await tick();
  assert.deepEqual(calls, ["old", "old", "new"]);
  assert.equal(q.getSnapshot()[0].status, "completed");
});

test("ordinary uploads default to create-only and keep the exact revision across retries", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const calls = [];
  const q = new UploadQueue(async (...args) => {
    calls.push([args[5], args[6]]);
    throw Error("conflict");
  });
  q.enqueue("a", "host", "/dir", [file("exists"), file("new")], {
    revisions: new Map([["exists", "expected"]]),
  });
  await tick();
  q.retry(q.getSnapshot()[0].id);
  await tick();
  assert.deepEqual(calls, [
    [false, "expected"],
    [true, undefined],
    [false, "expected"],
  ]);
});
test("pin, reorder and reopen preserve background sessions and keyboard order", () => {
  const f = fixture();
  const { useAppStore: s } = f.load("src/store.ts");
  const ids = ["a", "b", "c", "d"];
  s.setState({
    openIds: ids,
    sessions: ids.map((id) => ({ id, state: "active" })),
    activeId: "c",
  });
  const st = s.getState();
  st.pinView("b");
  st.moveView("c", "b");
  st.closeView("b");
  assert.deepEqual([...s.getState().openIds], ["b", "a", "c", "d"]);
  st.moveView("d", "a");
  assert.deepEqual([...s.getState().openIds], ["b", "d", "a", "c"]);
  st.closeOthers("c");
  assert.deepEqual([...s.getState().openIds], ["b", "c"]);
  st.reopen();
  st.reopen();
  assert.equal(s.getState().closedViews.length, 0);
  assert.equal(s.getState().sessions.length, 4);
  assert.equal(new Set(s.getState().openIds).size, 4);
  assert.deepEqual(JSON.parse(f.storage.get("sshx.views.v2")).ids, [
    ...s.getState().openIds,
  ]);
});

test("immediate retry after cancel waits for the old request to settle", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const requests = [];
  const q = new UploadQueue(
    (...args) => new Promise((resolve) => requests.push({ args, resolve })),
  );
  q.enqueue("a", "host", "/", [file("retry")]);
  const id = q.getSnapshot()[0].id;
  q.cancel(id);
  q.retry(id);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].args[4].aborted);
  requests[0].resolve();
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].args[1], "/retry");
  requests[1].resolve();
  await tick();
  assert.equal(q.getSnapshot()[0].status, "completed");
});
test("repeated uploads bound completed history without discarding failed jobs", async () => {
  const { UploadQueue } = fixture().load("src/sftp/transfers.ts");
  const q = new UploadQueue(async (_, path) => {
    if (path === "/keep") throw Error("offline");
  });
  q.enqueue("a", "host", "/", [file("keep")]);
  for (let i = 0; i < 105; i++) {
    q.enqueue("a", "host", "/", [file(String(i))]);
    await tick();
  }
  const jobs = q.getSnapshot();
  assert.equal(jobs.filter((j) => j.status === "completed").length, 100);
  assert.equal(jobs.at(-1).name, "104");
  assert.equal(jobs[0].file.name, "keep");
});
