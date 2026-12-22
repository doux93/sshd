import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  watchSockets,
} from "./fixtures";
import type { Page } from "@playwright/test";
test.use({ serverGroup: "terminal-guards" });
test.beforeEach(async ({ page, app, context }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop terminal input");
  await loginAPI(context.request, app);
  const ids = [];
  for (const name of ["编辑区", "日志区"]) {
    const host = await createHost(
      context.request,
      app,
      name + info.title.slice(0, 3),
    );
    ids.push((await connectHost(context.request, app, host.id)).id);
  }
  await watchSockets(page);
  await page.addInitScript(
    (ids) =>
      localStorage.setItem(
        "sshx.views.v2",
        JSON.stringify({ ids, active: ids[0] }),
      ),
    ids,
  );
  await page.goto(app.url);
  await expect
    .poll(() => page.evaluate(() => (window as any).__sshxTest.received))
    .toContain(" $ ");
});
const sent = (page: Page) =>
  page.evaluate(() => (window as any).__sshxTest.sent);
test("split pane search does not send a query to the remote shell", async ({
  page,
}) => {
  await page.getByRole("button", { name: "分屏", exact: true }).click();
  await page.getByRole("button", { name: "搜索终端", exact: true }).click();
  const search = page.getByLabel("搜索内容");
  await expect(search).toBeFocused();
  const other = page.getByRole("region", { name: /终端窗格 日志区/ });
  await other.locator(".xterm-screen").click();
  await expect(other.locator(".xterm-helper-textarea")).toBeFocused();
  // Keyboard/accessibility focus has no preceding pointerdown.
  await search.focus();
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );

  await page.keyboard.type("private-query");
  expect(await sent(page)).toBe("");
  await expect(search).toHaveValue("private-query");
  await search.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(search).toBeFocused();
  await search.press("Escape");
  await page.getByRole("button", { name: "文件", exact: true }).click();
  const path = page.getByLabel("远端目录");
  await expect(path).toHaveValue(/\/remote$/);
  await path.fill("路径草稿");
  await path.dispatchEvent("keydown", {
    key: "Escape",
    keyCode: 27,
    isComposing: true,
  });
  await expect(path).toHaveValue("路径草稿");
  await path.press("Escape");
  await expect(path).toHaveValue(/\/remote$/);
  expect(await sent(page)).toBe("");
});
test("assistant context opt-in resets on close and Escape during IME stays local", async ({
  page,
}) => {
  const open = page.getByRole("button", { name: "命令助手", exact: true });
  const prompt = page.getByLabel("命令需求");
  const include = page.getByLabel(/附带最近终端输出/);
  await open.click();
  await include.check();
  await page.getByRole("button", { name: "关闭 AI 助手" }).click();
  await open.click();
  await expect(prompt).toBeFocused();
  await expect(include).not.toBeChecked();
  await prompt.fill("已有草稿");
  await prompt.dispatchEvent("keydown", {
    key: "Escape",
    code: "Escape",
    keyCode: 27,
    isComposing: true,
  });
  await expect(prompt).toHaveValue("已有草稿");
  const requests: boolean[] = [];
  await page.route("**/api/ai/ctrlk", (r) => {
    requests.push(r.request().postDataJSON().includeContext);
    return r.fulfill({ status: 503, json: { error: "服务暂停" } });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "ceshi",
    selectionStart: 5,
    selectionEnd: 5,
  });
  await expect(
    page.getByRole("button", { name: "生成", exact: true }),
  ).toBeDisabled();
  await prompt.evaluate((el) => (el as HTMLInputElement).form!.requestSubmit());
  await cdp.send("Input.insertText", { text: "测试" });
  await cdp.detach();
  await include.check();
  const submit = page.getByRole("button", { name: "生成", exact: true });
  await submit.click();
  await expect(submit).toBeEnabled();
  await expect(include).not.toBeChecked();
  await submit.click();
  await expect.poll(() => requests).toEqual([true, false]);
  await expect(submit).toBeEnabled();
  await prompt.focus();
  await prompt.press("Escape");
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  expect(await sent(page)).toBe("");
});
test("closing socket retains the local draft for explicit retry", async ({
  page,
}) => {
  await page.getByRole("button", { name: "中文输入", exact: true }).click();
  const draft = page.getByLabel("待插入文本");
  await draft.fill("保留这一句");
  const insert = page.getByRole("button", { name: "插入终端" });
  await insert.evaluate((button) => {
    (window as any).__sshxTest.sockets.at(-1).close();
    (button as HTMLButtonElement).click();
  });
  await expect(draft).toHaveValue("保留这一句");
  await expect
    .poll(() => page.evaluate(() => (window as any).__sshxTest.sockets.length))
    .toBeGreaterThan(1);
  await expect(insert).toBeEnabled();
  expect(await sent(page)).toBe("");
  await insert.click();
  await expect.poll(() => sent(page)).toBe("保留这一句");
});
test("oversized UTF-8 paste never breaks sibling sessions", async ({
  page,
}) => {
  await page.getByRole("button", { name: "分屏", exact: true }).click();
  await expect(page.locator(".xterm-screen")).toHaveCount(2);
  await page
    .locator(".xterm-helper-textarea")
    .first()
    .evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "中".repeat(350000));
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        }),
      );
    });
  expect((await sent(page)).length).toEqual(0);
  const warning = page.getByText(/粘贴内容过大/);
  await expect(warning).toBeVisible();
  await page.getByLabel("关闭错误提示").click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => "中".repeat(350000) + "\n" },
    });
  });
  await page.locator(".xterm-screen").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "粘贴", exact: true }).click();
  await expect(warning).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByLabel("关闭错误提示").click();
  await page.getByRole("button", { name: "中文输入", exact: true }).click();
  const input = page.getByLabel("待插入文本");
  await input.fill("中".repeat(350000));
  await expect(warning).toBeVisible();
  await expect(page.getByRole("button", { name: "插入终端" })).toBeDisabled();
  await input.fill("小段");
  await expect(page.getByRole("button", { name: "插入终端" })).toBeEnabled();
  await input.press("Escape");
  const other = page.getByRole("region", { name: /终端窗格 日志区/ });
  await other.locator(".xterm-screen").click();
  await page.keyboard.type("ok");
  await expect.poll(() => sent(page)).toBe("ok");
  expect(
    await page.evaluate(() => (window as any).__sshxTest.sockets.length),
  ).toEqual(1);
});

test("layout switches keep typing in the selected terminal", async ({
  page,
}) => {
  const active = page.locator('[data-focused="true"] .xterm-helper-textarea');
  await expect(active).toBeFocused();
  for (const name of ["分屏", "上下排列", "左右排列", "退出分屏"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(active).toBeFocused({ timeout: 1500 });
    await page.keyboard.press("a");
    if (name === "分屏") {
      await page.setViewportSize({ width: 1024, height: 720 });
      await expect(
        page.getByRole("button", { name: "上下排列", exact: true }),
      ).toBeHidden();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.keyboard.press("Alt+2");
    }
  }
  await expect(
    page.getByRole("region", { name: /终端窗格 日志区/ }),
  ).toBeVisible();
  expect(await sent(page)).toBe("aaaa");
});

test("missing per-key IME flags never flush preedit or switch panes", async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  const input = page.locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  await cdp.send("Input.imeSetComposition", {
    text: "pinyin",
    selectionStart: 6,
    selectionEnd: 6,
  });
  const preedit = page.locator(".composition-view.active");
  await expect(preedit).toHaveText("pinyin");
  for (const [key, code, keyCode] of [
    ["ArrowRight", "ArrowRight", 39],
    ["Enter", "Enter", 13],
    ["2", "Digit2", 50],
  ] as const) {
    await input.dispatchEvent("keydown", {
      key,
      code,
      keyCode,
      altKey: code === "Digit2",
      isComposing: false,
    });
    expect(await sent(page)).toBe("");
    await expect(preedit).toHaveText("pinyin");
  }
  await cdp.send("Input.insertText", { text: "拼音" });
  await expect.poll(() => sent(page)).toBe("拼音");
  await page.keyboard.press("Enter");
  expect(await sent(page)).toBe("拼音\r");
  await page.keyboard.press("Alt+2");
  await expect(
    page.getByRole("region", { name: /终端窗格 日志区/ }),
  ).toBeVisible();
});

test("a delayed clipboard read cannot paste after window deactivation", async ({
  page,
}) => {
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () =>
          new Promise((resolve) => {
            (window as any).resolveRead = resolve;
          }),
      },
    }),
  );
  await page.locator(".xterm-screen").click({ button: "right" });
  await page.getByRole("menuitem", { name: "粘贴", exact: true }).click();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    (window as any).resolveRead("old-text");
  });
  await page.keyboard.press("x");
  expect(await sent(page)).toBe("x");
});

test("terminal paste rejects hidden control keys and previews tabs on both paths", async ({
  page,
}) => {
  const input = page.locator(".xterm-helper-textarea");
  const preview = page.getByRole("alertdialog");
  for (const viaMenu of [false, true]) {
    const paste = async (value: string) => {
      if (viaMenu) {
        await page.evaluate((text) => {
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { readText: async () => text },
          });
        }, value);
        await page.locator(".xterm-screen").click({ button: "right" });
        await page.getByRole("menuitem", { name: "粘贴", exact: true }).click();
      } else {
        await input.evaluate((el, text) => {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: data,
            }),
          );
        }, value);
      }
    };
    const before = await sent(page);
    await paste("文本\x1b[31m");
    expect(await sent(page)).toBe(before);
    await expect(page.getByText(/粘贴内容含控制字符/)).toBeVisible();
    await page.getByLabel("关闭错误提示").click();
    await input.focus();
    await paste("甲\t乙");
    await expect(preview).toContainText("甲⇥乙");
    expect(await sent(page)).toBe(before);
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    expect(await sent(page)).toBe(before);
    await paste("甲\t乙");
    await preview.getByRole("button", { name: "确认粘贴" }).click();
    await expect.poll(() => sent(page)).toBe(before + "甲\t乙");
    await expect(input).toBeFocused();
  }
});
