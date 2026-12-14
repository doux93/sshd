import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  watchSockets,
  assertFits,
} from "./fixtures";
import { join } from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
test.use({ serverGroup: "workspace" });
test("paste preview, directory upload and recoverable editor conflicts fit laptop screens", async ({
  page,
  context,
  app,
}, info) => {
  test.skip(info.project.name !== "desktop", "Desktop workbench");
  await loginAPI(context.request, app);
  const host = await createHost(context.request, app, "工作区 · 配置环境");
  const session = await connectHost(context.request, app, host.id);
  await watchSockets(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto(app.url + "/?node=" + host.id);
  await expect(page.getByRole("tab", { name: host.name })).toBeVisible();
  await page.locator(".xterm-screen").click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__sshxTest.received.length))
    .toBeGreaterThan(0);
  const sent = () => page.evaluate(() => (window as any).__sshxTest.sent);
  const paste = () =>
    page
      .locator(".xterm-helper-textarea")
      .first()
      .evaluate((el) => {
        const data = new DataTransfer();
        data.setData("text/plain", "FIRST_LINE\r\nSECOND_LINE\r\n");
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
          }),
        );
      });
  const before = await sent();
  await paste();
  const preview = page.getByRole("alertdialog", { name: "确认多行粘贴" });
  await expect(preview).toContainText("SECOND_LINE↵");
  await expect(preview.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  expect(await sent()).toBe(before);
  await paste();
  await preview.getByRole("button", { name: "确认粘贴" }).click();
  await expect.poll(sent).toContain("FIRST_LINE\rSECOND_LINE\r");
  await page.getByRole("button", { name: "文件", exact: true }).click();
  const path = page.getByLabel("远端目录");
  await expect(path).toHaveValue(/\/remote$/);
  const base = await path.inputValue();
  const folder = info.outputPath("资料 包");
  mkdirSync(join(folder, "子目录"), { recursive: true });
  writeFileSync(join(folder, "子目录", "配置.txt"), "first\n");
  writeFileSync(join(folder, "第二份.txt"), "second");
  async function choose() {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "上传文件夹", exact: true }).click();
    await (await chooser).setFiles(folder);
  }
  await choose();
  const modal = page.getByRole("dialog", { name: "上传文件夹" });
  await expect(modal.getByLabel("新目录名称")).toHaveValue("资料 包");
  await modal.getByRole("button", { name: "开始上传" }).click();
  const queue = page.getByRole("complementary", { name: "上传队列" });
  await expect(queue.getByText("已完成", { exact: true })).toHaveCount(2);
  await queue.getByRole("button", { name: "收起上传队列" }).click();
  await expect(page.getByTitle("打开目录 资料 包")).toBeVisible();
  await choose();
  await expect(modal.getByRole("button", { name: "开始上传" })).toBeDisabled();
  await modal.getByRole("button", { name: "取消" }).click();
  await page.getByTitle("打开目录 资料 包").click();
  await page.getByTitle("打开目录 子目录").click();
  await page.getByRole("button", { name: "切换浅色主题" }).click();
  await page
    .getByRole("button", { name: "编辑 配置.txt", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: /编辑远端文件/ });
  const input = editor.getByLabel("文件内容");
  await expect(input).toHaveValue("first\n");
  await input.fill("保留我的草稿\n");
  const query =
    "?session=" +
    session.id +
    "&path=" +
    encodeURIComponent(base + "/资料 包/子目录/配置.txt");
  const upload = app.url + "/api/files/upload" + query;
  expect(
    (
      await context.request.post(upload + "&createOnly=1", {
        data: Buffer.from("bad"),
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await context.request.post(upload, { data: Buffer.from("外部修改\n") })
    ).status(),
  ).toBe(200);
  await input.press("Control+s");
  await expect(editor.getByLabel("远端当前内容")).toHaveValue("外部修改\n");
  await expect(input).toHaveValue("保留我的草稿\n");
  await expect(
    editor.getByRole("button", { name: /保存 \(Ctrl/ }),
  ).toBeDisabled();
  await expect(
    editor.getByRole("button", { name: /首处差异 · 第 1 行/ }),
  ).toBeVisible();
  await assertFits(page);
  await page.setViewportSize({ width: 760, height: 550 });
  await expect(
    editor.getByRole("button", { name: "保留草稿，更新基准" }),
  ).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1024, height: 640 });
  await info.attach("conflict-light", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  const download = page.waitForEvent("download");
  await editor.getByRole("button", { name: "下载草稿" }).click();
  expect(readFileSync(await (await download).path(), "utf8")).toBe(
    "保留我的草稿\n",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "保留草稿，更新基准" }).click();
  await expect(editor.getByLabel("保存前在同目录备份")).toBeChecked();
  expect(
    await (
      await context.request.get(app.url + "/api/files/download" + query)
    ).text(),
  ).toBe("外部修改\n");
  await input.press("Control+s");
  await expect(editor.getByRole("status")).toContainText("已保存");
  expect(
    await (
      await context.request.get(app.url + "/api/files/download" + query)
    ).text(),
  ).toBe("保留我的草稿\n");
});
