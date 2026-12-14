import { test, expect, loginAPI, createHost, connectHost } from "./fixtures";

test.use({ serverGroup: "session-load" });
test("multiplexed terminals keep concurrent output on the correct channel", async ({
  page,
  context,
  app,
}, info) => {
  test.skip(info.project.name !== "desktop", "Desktop multi-session load");
  const count = process.env.SSHX_SOAK_SECONDS ? 50 : 20;
  const seconds = Number(process.env.SSHX_SOAK_SECONDS || 0);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 72 * 3600)
    throw Error("Invalid SSHX_SOAK_SECONDS");
  test.setTimeout(90000 + seconds * 1000);
  await loginAPI(context.request, app);
  const host = await createHost(context.request, app, "Local fixture");
  const first = await connectHost(context.request, app, host.id);
  const ids = [first.id];
  while (ids.length < count) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(5, count - ids.length) }, () =>
        connectHost(context.request, app, host.id),
      ),
    );
    ids.push(...batch.map((s) => s.id));
  }
  expect(new Set(ids).size).toBe(count);
  await page.goto(app.url + "/api/health");
  const result = await page.evaluate(
    async ({ ids, seconds }) => {
      const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
      ws.binaryType = "arraybuffer";
      const decoder = new TextDecoder(),
        encoder = new TextEncoder();
      const buffers = ids.map(() => "");
      const attached = new Set<number>();
      let error = "",
        total = 0;
      ws.onmessage = (e) => {
        if (typeof e.data === "string") {
          const m = JSON.parse(e.data);
          if (m.type === "attached") attached.add(m.channelId);
          if (m.type === "error" || m.type === "channel-closed") error = m.type;
          return;
        }
        const a = new Uint8Array(e.data),
          i = a[0] - 1;
        if (i < 0 || i >= buffers.length) {
          error = "unexpected channel";
          return;
        }
        total += a.length - 1;
        const tail = buffers[i] + decoder.decode(a.subarray(1));
        for (const match of tail.matchAll(/WORK_(\d+)_/g))
          if (Number(match[1]) !== i) error = "cross-channel output";
        buffers[i] = tail.slice(-512);
      };
      ws.onclose = () => {
        error = "socket closed";
      };
      async function waitFor(ready: () => boolean) {
        const start = Date.now();
        while (!ready()) {
          if (error || Date.now() - start > 15000)
            throw Error(error || "missing terminal response");
          await new Promise((r) => setTimeout(r, 20));
        }
        if (error) throw Error(error);
      }
      await waitFor(() => ws.readyState === WebSocket.OPEN);
      ids.forEach((sessionId, i) =>
        ws.send(
          JSON.stringify({
            type: "attach",
            sessionId,
            channelId: i + 1,
            cols: 120,
            rows: 32,
            sizeMode: "negotiate",
          }),
        ),
      );
      await waitFor(() => attached.size === ids.length);
      const start = Date.now();
      let rounds = 0;
      do {
        if (rounds)
          await new Promise((r) => setTimeout(r, seconds ? 3000 : 50));
        const round = rounds++;
        ids.forEach((_, i) => {
          const payload = encoder.encode(
            "WORK_" +
              i +
              "_" +
              round +
              " " +
              "x".repeat(round === 0 ? 8192 : 96) +
              "\r",
          );
          const data = new Uint8Array(1 + payload.length);
          data[0] = i + 1;
          data.set(payload, 1);
          ws.send(data);
        });
        await waitFor(() =>
          buffers.every((t, i) =>
            t.includes("WORK_" + i + "_" + round + ": command not found"),
          ),
        );
      } while (rounds < 3 || Date.now() - start < seconds * 1000);
      ws.close();
      return {
        count: ids.length,
        rounds,
        received: total,
        elapsedMs: Date.now() - start,
      };
    },
    { ids, seconds },
  );
  expect(result.received).toBeGreaterThan(count * 8192);
  console.log("Session load", JSON.stringify(result));
  const sessions = await (
    await context.request.get(app.url + "/api/sessions")
  ).json();
  expect(sessions.filter((s: any) => s.state === "active")).toHaveLength(count);
  for (const id of ids)
    expect(
      (await context.request.delete(app.url + "/api/sessions/" + id)).ok(),
    ).toBeTruthy();
  expect(
    await (await context.request.get(app.url + "/api/sessions")).json(),
  ).toHaveLength(0);
});
