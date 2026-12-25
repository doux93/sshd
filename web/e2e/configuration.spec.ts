import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  assertFits,
} from "./fixtures";
test.use({ serverGroup: "configuration" });
test.beforeEach(async ({ app, context, page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop settings");
  await loginAPI(context.request, app);
  await page.setViewportSize({ width: 1024, height: 640 });
});

test("stored SSH credentials require an explicit decision on a different login", async ({
  page,
  app,
  context,
}) => {
  const req = context.request;
  const host = await createHost(req, app, "登录配置");
  const get = async () =>
    (await (await req.get(app.url + "/api/nodes")).json()).find(
      (n) => n.id === host.id,
    );
  const edited = { ...host, config: { ...host.config, user: "different" } };
  const draft = await req.post(app.url + "/api/connections/test", {
    data: { ...edited, nodeId: host.id },
  });
  expect(draft.status()).toBe(400);
  await page.goto(app.url);
  const edit = async () => {
    await page.getByLabel("登录配置 操作").click();
    await page.getByRole("menuitem", { name: "编辑连接" }).click();
  };
  await edit();
  const dialog = page.getByRole("dialog", { name: "编辑主机" });
  const clear = dialog.getByLabel("保存时清除已保存的密码");
  const save = dialog.getByRole("button", { name: "保存主机" });
  await dialog.getByLabel(/^密码/).fill("draft-only");
  await dialog.getByLabel("登录用户").fill("different");
  await expect(dialog.getByLabel("密码", { exact: true })).toHaveValue("");
  await dialog.getByRole("button", { name: "测试连接" }).click();
  await expect(dialog.getByRole("alert")).toContainText("登录目标已更改");
  await save.click();
  await expect(dialog).toBeVisible();
  await clear.check();
  await dialog.getByRole("button", { name: "取消" }).click();
  expect((await get()).config.hasPassword).toBe(true);
  await edit();
  await expect(clear).not.toBeChecked();
  await dialog.getByLabel("登录用户").fill("different");
  await clear.check();
  await save.click();
  await expect(dialog).toBeHidden();
  const after = (await get()).config;
  expect(after.hasPassword).toBeFalsy();
  expect(after.user).toBe("different");
  await edit();
  await expect(clear).toHaveCount(0);
  await dialog.getByLabel("登录用户").fill("test");
  await dialog.getByLabel("密码", { exact: true }).fill("secret");
  await save.click();
  await expect(dialog).toBeHidden();
  await connectHost(req, app, host.id);
});

test("collapsed monitor fields cannot bypass checks and disabling keeps rules dormant", async ({
  page,
  context,
  app,
}) => {
  const req = context.request;
  const host = await createHost(req, app, "采集配置");
  await page.goto(app.url);
  const dialog = page.getByRole("dialog", { name: "编辑主机" });
  const advanced = dialog.getByRole("button", { name: /高级设置/ });
  const edit = async () => {
    await page.getByLabel("采集配置 操作").click();
    await page.getByRole("menuitem", { name: "编辑连接" }).click();
    await advanced.click();
  };
  const save = dialog.getByRole("button", { name: "保存主机" });
  const monitor = dialog.getByLabel("启用主机监控");
  const interval = dialog.getByLabel("采集间隔（秒）");
  const threshold = dialog.getByLabel("阈值");
  await edit();
  await monitor.check();
  await interval.fill("1");
  await advanced.click();
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("采集间隔");
  await interval.fill("3");
  await dialog.getByRole("button", { name: "添加规则" }).click();
  await threshold.fill("");
  await expect(threshold).toHaveValue("");
  await threshold.fill("101");
  await advanced.click();
  await dialog.getByRole("button", { name: "测试连接" }).click();
  await expect(dialog.getByRole("alert")).toContainText("阈值");
  await threshold.fill("77.5");
  await assertFits(page);
  await save.click();
  await expect(dialog).toBeHidden();
  const active = await connectHost(req, app, host.id);
  const state = async (id: string) =>
    (await (await req.get(app.url + "/api/sessions")).json()).find(
      (s) => s.id === id,
    ).monitored;
  await expect
    .poll(
      async () =>
        (await (await req.get(app.url + "/api/metrics/" + host.id)).json())
          .samples?.[0]?.memUsage,
    )
    .toBe(75);
  expect(await state(active.id)).toBe(true);
  await edit();
  await expect(interval).toHaveValue("3");
  await expect(threshold).toHaveValue("77.5");
  await interval.fill("9");
  await threshold.fill("88");
  await monitor.uncheck();
  await save.click();
  await expect(dialog).toBeHidden();
  const direct = await connectHost(req, app, host.id);
  expect(await state(direct.id)).toBe(false);
  expect(await state(active.id)).toBe(true);
  await page.reload();
  await edit();
  await expect(monitor).not.toBeChecked();
  await monitor.check();
  await expect(interval).toHaveValue("9");
  await expect(threshold).toHaveValue("88");
  await save.click();
  await expect(dialog).toBeHidden();
  const resumed = await connectHost(req, app, host.id);
  expect(await state(resumed.id)).toBe(true);
});

test("model-only edits retain the key but changing the destination requires a new one", async ({
  page,
  app,
  context,
}) => {
  const req = context.request;
  const cfg = app.url + "/api/ai/config";
  const first = { provider: "openai", baseURL: app.modelURL, model: "local" };
  expect(
    (await req.post(cfg, { data: { ...first, apiKey: "test-only" } })).status(),
  ).toBe(200);
  await page.goto(app.url);
  await page.getByRole("button", { name: "AI 设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "AI 设置" });
  const key = dialog.getByLabel(/^API Key/);
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  await dialog.getByLabel("模型 ID").fill("second");
  await save.click();
  await expect(dialog.getByRole("status")).toContainText("已保存");
  await key.fill("pending-only");
  await dialog.getByLabel("服务地址（选填）").fill(app.modelURL + "/v2");
  await expect(key).toHaveValue("");
  await expect(dialog.getByText(/原密钥不会用于新地址/)).toBeVisible();
  await save.click();
  await expect(key).toBeFocused();
  expect(await (await req.get(cfg)).json()).toEqual({
    ...first,
    model: "second",
    hasKey: true,
  });
  await dialog
    .getByRole("combobox", { name: /模型服务/ })
    .selectOption("anthropic");
  await expect(dialog.getByLabel("服务地址（选填）")).toHaveValue("");
  await dialog.getByLabel("服务地址（选填）").fill(app.modelURL);
  await key.fill("replacement-only");
  await save.click();
  await expect(dialog.getByRole("status")).toContainText("已保存");
  await expect(key).toHaveValue("");
  expect(await (await req.get(cfg)).json()).toEqual({
    ...first,
    model: "second",
    provider: "anthropic",
    hasKey: true,
  });
});

test("browser preferences survive reload independently of unsaved model edits", async ({
  page,
  app,
}) => {
  await page.goto(app.url);
  await page.getByRole("button", { name: "切换浅色主题" }).click();
  await page.getByLabel("工作台诊断与显示设置").click();
  await page.getByRole("button", { name: "紧凑" }).click();
  await page.keyboard.press("Escape");
  const settings = page.getByRole("button", { name: "AI 设置", exact: true });
  await settings.click();
  const shortcut = page.getByLabel("命令助手快捷键");
  await shortcut.selectOption("ctrl-k");
  const model = page.getByLabel("模型 ID");
  await expect(model).toBeEnabled();
  const previous = await model.inputValue();
  await model.fill("discard");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "切换深色主题" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-density", "0");
  await settings.click();
  await expect(shortcut).toHaveValue("ctrl-k");
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue(previous);
});

test("blocked browser storage does not prevent startup or pretend to save commands and tags", async ({
  page,
  app,
  context,
}) => {
  await createHost(context.request, app, "标签存储");
  await page.addInitScript(() => {
    let blocked = true;
    window.addEventListener("test-storage-toggle", () => {
      blocked = !blocked;
    });
    for (const key of ["localStorage", "sessionStorage"] as const) {
      const original = window[key];
      Object.defineProperty(window, key, {
        get() {
          if (!blocked) return original;
          throw new DOMException("Unavailable", "SecurityError");
        },
      });
    }
  });
  const toggle = () =>
    page.evaluate(() => window.dispatchEvent(new Event("test-storage-toggle")));
  await page.goto(app.url);
  await expect(page.getByText(/浏览器未能保存部分设置/)).toBeVisible();
  await page.getByLabel("工作台诊断与显示设置").click();
  await expect(page.getByTitle("还原默认字号")).toHaveText("15 px");
  await page.getByLabel("放大字号").click();
  await expect(page.getByTitle("还原默认字号")).toHaveText("16 px");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "常用命令", exact: true }).click();
  const commands = page.getByRole("dialog", { name: "常用命令" });
  await commands.getByLabel("命令名称").fill("磁盘");
  await commands.getByLabel("命令内容").fill("df -h");
  await commands.getByRole("button", { name: "收藏命令" }).click();
  await expect(commands.getByRole("status")).toContainText("未保存");
  await expect(commands.getByLabel("命令内容")).toHaveValue("df -h");
  await toggle();
  await commands.getByRole("button", { name: "收藏命令" }).click();
  await expect(commands.getByRole("status")).toHaveText("已保存");
  await expect(commands.getByRole("article")).toHaveCount(1);
  await toggle();
  await page.keyboard.press("Escape");
  await page.getByLabel("标签存储 操作").click();
  await page.getByRole("menuitem", { name: "标签与分组" }).click();
  const tags = page.getByRole("dialog", { name: "整理主机" });
  await tags.getByRole("button", { name: "生产", exact: true }).click();
  await tags.getByRole("button", { name: "应用更改" }).click();
  await expect(tags.getByRole("alert")).toContainText("标签未保存");
  await expect(tags.getByLabel("标签名称")).toHaveValue("生产");
  await toggle();
  await tags.getByRole("button", { name: "应用更改" }).click();
  await expect(tags).toBeHidden();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("sshx.commands") ?? "[]").length,
    ),
  ).toBe(1);
  expect(
    await page.evaluate(() => localStorage.getItem("sshx.hostTags")),
  ).toContain("生产");
});
