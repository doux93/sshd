import {
  test as baseTest,
  expect,
  loginAPI,
  createHost,
  connectHost,
  watchSockets,
} from "./fixtures";

const test = baseTest.extend<{ terminal: string }>({
  terminal: async ({ context, app, page }, use, info) => {
    test.skip(
      info.project.name !== "desktop",
      "Desktop clipboard and remote editor",
    );
    await loginAPI(context.request, app);
    const host = await createHost(
      context.request,
      app,
      "稳定性" + info.title.slice(0, 5),
    );
    const session = await connectHost(context.request, app, host.id);
    await watchSockets(page);
    await page.goto(app.url + "/?node=" + host.id);
    await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => (window as any).__sshxTest.received))
      .toContain(" $ ");
    await use(session.id);
  },
});
test.use({ serverGroup: "stability" });
test("paste resolves only for the original uninterrupted input", async ({
  page,
  terminal,
}) => {
  expect(terminal).toBeTruthy();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () =>
          new Promise((resolve) => {
            (window as any).resolvePaste = resolve;
          }),
      },
    });
  });
  const read = async () => {
    await page.locator(".xterm-screen").click({ button: "right" });
    await page.getByRole("menuitem", { name: "粘贴", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => typeof (window as any).resolvePaste))
      .toBe("function");
  };
  const complete = (text: string) =>
    page.evaluate((text) => {
      (window as any).resolvePaste(text);
      delete (window as any).resolvePaste;
    }, text);
  const sent = () => page.evaluate(() => (window as any).__sshxTest.sent);
  await read();
  await page.keyboard.press("Control+Shift+f");
  const search = page.getByLabel("搜索内容");
  await search.fill("正在搜索");
  await complete("STALE");
  expect(await sent()).toBe("");
  await expect(search).toBeFocused();
  await search.press("Escape");
  await read();
  await page.keyboard.type("abc");
  await complete("OLD");
  expect(await sent()).toBe("abc");
  await read();
  await page.keyboard.press("Control+Shift+f");
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await complete("OUTDATED\n");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await read();
  await complete("有效");
  await expect.poll(sent).toBe("abc有效");
});

test.describe("SFTP", () => {
  test.beforeEach(async ({ page, terminal }) => {
    expect(terminal).toBeTruthy();
    await page.getByRole("button", { name: "文件", exact: true }).click();
    const path = page.getByLabel("远端目录");
    await expect(path).toHaveValue(/\/remote$/);
  });
  test("retry uses the directory that actually failed", async ({ page }) => {
    const path = page.getByLabel("远端目录");
    const base = await path.inputValue();
    await page.route(
      "**/api/files/list?*",
      (r) => r.fulfill({ status: 503, body: "temporary" }),
      { times: 1 },
    );
    await page.getByRole("button", { name: "上级目录" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "无法打开" }),
    ).toBeVisible();
    await expect(path).toHaveValue(base);
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await expect(path).toHaveValue(base.slice(0, base.lastIndexOf("/")));
    await page.getByRole("button", { name: "后退", exact: true }).click();
    await expect(path).toHaveValue(base);
  });
  test.describe("existing files", () => {
    test.beforeEach(async ({ page, context, app, terminal }) => {
      const base = await page.getByLabel("远端目录").inputValue();
      const query =
        "?session=" +
        terminal +
        "&path=" +
        encodeURIComponent(base + "/mixed.txt");
      expect(
        (
          await context.request.post(app.url + "/api/files/upload" + query, {
            data: Buffer.from("win\r\nlinux\nend\r\n"),
          })
        ).status(),
      ).toBe(200);
      await page.getByRole("button", { name: "刷新目录" }).click();
      await expect(
        page.getByRole("button", { name: "编辑 mixed.txt", exact: true }),
      ).toBeVisible();
    });
    test("mixed line endings are rejected without offering to overwrite", async ({
      page,
    }) => {
      await page
        .getByRole("button", { name: "编辑 mixed.txt", exact: true })
        .click();
      const editor = page.getByRole("dialog", { name: /编辑远端文件/ });
      await expect(editor.getByRole("alert")).toContainText("混合换行");
      await expect(
        editor.getByRole("button", { name: /保存 \(Ctrl/ }),
      ).toBeDisabled();
      await expect(editor.getByLabel("文件内容")).toHaveCount(0);
    });

    test("upload checks expire after navigating away and back", async ({
      page,
    }) => {
      const path = page.getByLabel("远端目录");
      const base = await path.inputValue();
      let release!: () => void;
      const delayed = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/files/revision?*", async (route) => {
        const response = await route.fetch();
        await delayed;
        await route.fulfill({ response });
      });
      const prompts: string[] = [];
      page.on("dialog", async (d) => {
        prompts.push(d.message());
        await d.dismiss();
      });
      const checking = page.waitForRequest("**/api/files/revision?*");
      await page.locator("input[type=file]").setInputFiles({
        name: "mixed.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("new"),
      });
      await checking;
      await page.getByRole("button", { name: "上级目录" }).click();
      await expect(path).not.toHaveValue(base);
      await page.getByRole("button", { name: "后退", exact: true }).click();
      await expect(path).toHaveValue(base);
      release();
      await expect(
        page.getByRole("button", { name: "上传文件", exact: true }),
      ).toBeEnabled();
      expect(prompts).toEqual([]);
      await expect(
        page.getByText("目录已变化，请重新选择。", { exact: true }),
      ).toBeVisible();
    });
  });
});
