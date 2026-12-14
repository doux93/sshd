import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  assertFits,
  watchSockets,
} from "./fixtures";
import { readFileSync } from "node:fs";
test.use({ serverGroup: "desktop-quality" });

test("pinned and moved tabs, labels, clipboard guard, safe copy and diagnostic report", async ({
  app,
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Desktop controls");
  await loginAPI(context.request, app);
  const nodes = [],
    ids = [];
  for (const name of ["测试甲", "测试乙", "测试丙"]) {
    const n = await createHost(context.request, app, name);
    nodes.push(n);
    ids.push((await connectHost(context.request, app, n.id)).id);
  }
  await page.addInitScript(
    (ids) =>
      localStorage.setItem(
        "sshx.views.v2",
        JSON.stringify({ ids, active: ids[0] }),
      ),
    ids,
  );
  await page.setViewportSize({ width: 1024, height: 640 });
  await watchSockets(page);
  await page.goto(app.url);
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const menu = (name: string) =>
    page.getByRole("menuitem", { name, exact: true });
  await tab("测试乙").click({ button: "right" });
  await menu("固定标签").click();
  await expect(page.getByRole("tab").first()).toHaveAccessibleName("测试乙");
  await tab("测试丙").dragTo(tab("测试甲"));
  await expect(page.getByRole("tab").nth(1)).toHaveAccessibleName("测试丙");
  await tab("测试丙").click({ button: "right" });
  await menu("关闭其他未固定标签").click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByRole("button", { name: "恢复上次关闭的标签" }).click();
  await expect(tab("测试甲")).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "取消固定 测试乙" }),
  ).toBeVisible();
  await page.getByLabel("测试甲 操作").click();
  await menu("标签与分组").click();
  const modal = page.getByRole("dialog", { name: "整理主机" });
  await modal.getByLabel("选择主机 测试丙").check();
  await modal.getByRole("button", { name: "生产", exact: true }).click();
  await modal.getByRole("button", { name: "应用更改" }).click();
  await expect(tab("测试甲")).toContainText("生产");
  await expect(tab("测试丙")).toContainText("生产");
  await page.getByLabel("测试甲 操作").click();
  await menu("复制连接配置").click();
  const copy = page.getByRole("dialog", { name: "新建主机" });
  await expect(copy.getByLabel("名称（选填）")).toHaveValue("测试甲 副本");
  await expect(copy.getByLabel("密码", { exact: true })).toHaveValue("");
  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => "FIRST\r\nSECOND\r" },
    }),
  );
  const before = await page.evaluate(() => (window as any).__sshxTest.sent);
  await page.locator(".xterm-screen").click({ button: "right" });
  await menu("粘贴").click();
  await expect(page.getByRole("alertdialog")).toContainText("SECOND");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => (window as any).__sshxTest.sent)).toBe(
    before,
  );
  await page.getByLabel("工作台诊断与显示设置").click();
  await page.getByRole("button", { name: "紧凑" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-density", "0");
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载脱敏报告" }).click();
  const report = readFileSync(await (await event).path(), "utf8");
  expect(JSON.parse(report).terminal).toBe("active");
  for (const value of [
    ...ids,
    ...nodes.map((n) => n.id),
    "测试甲",
    "127.0.0.1",
    "secret",
    "FIRST",
    "token",
  ])
    expect(report).not.toContain(value);
  await assertFits(page);
});

test("ordinary SFTP uploads and retries preserve a concurrent edit, selected downloads use one ZIP", async ({
  app,
  context,
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Desktop transfer controls");
  await loginAPI(context.request, app);
  const host = await createHost(context.request, app, "备份文件");
  const session = await connectHost(context.request, app, host.id);
  await page.goto(app.url + "/?node=" + host.id);
  await page.getByRole("button", { name: "文件", exact: true }).click();
  const path = page.getByLabel("远端目录");
  await expect(path).toHaveValue(/\/remote$/);
  const dir = await path.inputValue();
  const url = (action: string, name: string) =>
    app.url +
    "/api/files/" +
    action +
    "?session=" +
    session.id +
    "&path=" +
    encodeURIComponent(dir + "/" + name);
  const write = async (name: string, value: string) =>
    expect(
      (
        await context.request.post(url("upload", name), {
          data: Buffer.from(value),
        })
      ).status(),
    ).toBe(200);
  const file = "配置.txt",
    other = "info.txt";
  await write(file, "old");
  await write(other, "two");
  await page.getByLabel("刷新目录").click();
  const select = page.getByLabel("选择文件 " + file);
  await select.check();
  await page.getByLabel("选择文件 " + other).check();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "打包下载" }).click();
  const zip = readFileSync(await (await downloading).path());
  expect(zip.subarray(0, 2).toString()).toBe("PK");
  expect(zip.includes(Buffer.from(file))).toBeTruthy();
  expect(zip.includes(Buffer.from(other))).toBeTruthy();
  await page.getByRole("button", { name: "清空选择" }).click();
  await page.getByTitle("下载 " + file).click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "复制完整路径" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const selected = {
    name: file,
    mimeType: "text/plain",
    buffer: Buffer.from("replacement"),
  };
  page.once("dialog", (d) => d.accept());
  await page.route(
    "**/api/files/upload?**",
    async (route) => {
      const tag = route.request().headers()["if-match"];
      expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
      await write(file, "new");
      await route.continue();
    },
    { times: 1 },
  );
  await page.locator("input[type=file]").setInputFiles(selected);
  const queue = page.getByRole("complementary", { name: "上传队列" });
  await expect(queue.getByText(/未覆盖/)).toBeVisible();
  const retry = page.waitForResponse(
    (r) => r.url().includes("/api/files/upload?") && r.status() === 409,
  );
  await queue.getByRole("button", { name: "重试上传" }).click();
  await retry;
  expect(await (await context.request.get(url("download", file))).text()).toBe(
    "new",
  );
  await queue.getByLabel("收起上传队列").click();
  const late = "late.txt";
  await write(late, "external");
  await page
    .locator("input[type=file]")
    .setInputFiles({ ...selected, name: late });
  await expect(queue.getByText(/未覆盖/)).toHaveCount(2);
  expect(await (await context.request.get(url("download", late))).text()).toBe(
    "external",
  );
});
