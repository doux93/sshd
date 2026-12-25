import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  assertFits,
} from "./fixtures";
import { createServer, connect, type Socket } from "node:net";
import { once } from "node:events";

test.use({ serverGroup: "socks5" });
test.beforeEach(async ({ app, context }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop connection settings");
  await loginAPI(context.request, app);
});

test("proxy and jump cannot silently bypass each other", async ({
  context,
  app,
}) => {
  const request = context.request;
  const jump = await createHost(request, app, "入口主机");
  const node = await createHost(request, app, "目的主机");
  for (const patch of [
    { proxy: "127.0.0.1:1080", jumpNodeId: jump.id },
    { proxy: "socks5://127.0.0.1:1080" },
    { proxy: "localhost:65536" },
    { proxy: "user@example.invalid:8080" },
  ]) {
    const data = { ...node, config: { ...node.config, ...patch } };
    const draft = await request.post(app.url + "/api/connections/test", {
      data: { ...data, nodeId: node.id },
    });
    expect.soft(draft.status()).toBe(400);
    const update = await request.put(app.url + "/api/nodes/" + node.id, {
      data,
    });
    expect.soft(update.status()).toBe(400);
    const create = await request.post(app.url + "/api/nodes", { data });
    expect.soft(create.status()).toBe(400);
  }
});

// Accept only the test SSH server on loopback. Verify the actual path by
// counting successful SOCKS handshakes, independently of the UI state.
async function socksFixture(sshPort: number) {
  const sockets = new Set<Socket>();
  let count = 0;
  let reject = false;
  const track = (s: Socket) => {
    sockets.add(s);
    s.on("error", () => s.destroy());
    s.once("close", () => sockets.delete(s));
  };
  const server = createServer((client) => {
    track(client);
    let greeting = true;
    client.on("readable", read);
    function read() {
      if (greeting) {
        const hello = client.read(3);
        if (!hello) return;
        if (!hello.equals(Buffer.from([5, 1, 0]))) return client.destroy();
        if (reject) return client.end(Buffer.from([5, 255]));
        greeting = false;
        client.write(Buffer.from([5, 0]));
      }
      const target = client.read(10);
      if (!target) return;
      client.off("readable", read);
      if (
        !target.equals(
          Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, sshPort >> 8, sshPort & 255]),
        )
      )
        return client.destroy();
      const remote = connect(sshPort, "127.0.0.1", () => {
        count++;
        client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        client.pipe(remote).pipe(client);
      });
      track(remote);
      client.once("close", () => remote.destroy());
      remote.once("close", () => client.destroy());
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string")
    throw Error("missing loopback listener");
  return {
    address: "127.0.0.1:" + bound.port,
    count: () => count,
    rejectConnections() {
      reject = true;
    },
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

test("SOCKS5 switch persists and both test and saved SSH connections use the selected path", async ({
  page,
  context,
  app,
}, info) => {
  const proxy = await socksFixture(app.sshPort);
  try {
    const host = await createHost(context.request, app, "代理验证");
    const jump = await createHost(context.request, app, "备用入口");
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.goto(app.url);
    const dialog = page.getByRole("dialog", { name: "编辑主机" });
    const edit = async () => {
      await page.getByLabel("代理验证 操作").click();
      await page.getByRole("menuitem", { name: "编辑连接" }).click();
      await dialog.getByRole("button", { name: /高级设置/ }).click();
    };
    const save = async () => {
      await dialog.getByRole("button", { name: "保存主机" }).click();
      await expect(dialog).toBeHidden();
      await page.reload();
    };
    const toggle = dialog.getByLabel("使用 SOCKS5 代理", { exact: true });
    const input = dialog.getByLabel("代理地址", { exact: true });
    const hops = dialog.getByRole("combobox", { name: "跳板机", exact: true });
    const testConnection = dialog.getByRole("button", {
      name: "测试连接",
      exact: true,
    });
    await edit();
    await expect(toggle).not.toBeChecked();
    await hops.selectOption(jump.id);
    await expect(toggle).toBeDisabled();
    await hops.selectOption("");
    await toggle.check();
    await expect(hops).toBeDisabled();
    await testConnection.click();
    await expect(dialog.getByRole("alert")).toContainText("请填写 SOCKS5");
    await input.fill("http://127.0.0.1:80");
    await dialog.getByRole("button", { name: /高级设置/ }).click();
    await dialog.getByRole("button", { name: "保存主机" }).click();
    await expect(dialog.getByRole("alert")).toContainText("请填写 SOCKS5");
    await input.fill(proxy.address);
    await input.scrollIntoViewIfNeeded();
    await assertFits(page);
    await page.screenshot({ path: info.outputPath("proxy-settings.png") });
    await testConnection.click();
    await page.getByRole("button", { name: "信任并测试", exact: true }).click();
    await expect(dialog.getByRole("status")).toContainText("经 SOCKS5 代理");
    expect(proxy.count()).toBe(2);
    await save();
    await connectHost(context.request, app, host.id);
    expect(proxy.count()).toBe(3);
    await edit();
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(input).toBeHidden();
    await testConnection.click();
    await expect(dialog.getByRole("status")).toContainText("直接连接");
    await save();
    await connectHost(context.request, app, host.id);
    expect(proxy.count()).toBe(3);
    await edit();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(input).toHaveValue(proxy.address);
    await save();
    await connectHost(context.request, app, host.id);
    expect(proxy.count()).toBe(4);
    // The target is reachable directly. A proxy failure must not fall back.
    proxy.rejectConnections();
    const refused = await context.request.post(
      app.url + "/api/nodes/" + host.id + "/connect",
      { data: {} },
    );
    expect(refused.status()).toBe(502);
    expect((await refused.json()).code).toBe("proxy");
    expect(proxy.count()).toBe(4);
  } finally {
    proxy.close();
  }
});
