import type { Page } from "@playwright/test";
import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  watchSockets,
} from "./fixtures";

test.use({ serverGroup: "ime-reconnect" });
test.beforeEach(async ({ context, app, page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop keyboard and IME");
  await loginAPI(context.request, app);
  await watchSockets(page);
});

const sent = (page: Page) =>
  page.evaluate(() => (window as any).__sshxTest.sent);
const received = (page: Page) =>
  page.evaluate(() => (window as any).__sshxTest.received);
async function ime(page: Page) {
  // Exercise Chromium's composition lifecycle, including the pre-edit string,
  // instead of setting textarea.value or pasting the final text.
  const cdp = await page.context().newCDPSession(page);
  return {
    compose: (text: string) =>
      cdp.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      }),
    commit: (text: string) => cdp.send("Input.insertText", { text }),
  };
}
async function interrupt(page: Page) {
  await page.context().setOffline(true);
  await page.evaluate(() => (window as any).__sshxTest.sockets.at(-1).close());
  const paused = page.getByText("终端重连中，输入已暂停", { exact: true });
  await expect(paused.first()).toBeVisible();
  return async () => {
    await page.context().setOffline(false);
    await expect(paused).toHaveCount(0);
  };
}

test("reconnect discards unfinished pinyin and restores Chinese composition without taking focus from search", async ({
  page,
  context,
  app,
}) => {
  const host = await createHost(context.request, app, "中文重连");
  await connectHost(context.request, app, host.id);
  await page.goto(app.url + "/?node=" + host.id);
  await expect.poll(() => received(page)).toContain(" $ ");
  const input = page.locator(".xterm-helper-textarea");
  const { compose, commit } = await ime(page);
  await expect(input).toBeFocused();
  await compose("nihao");
  await commit("你好");
  await expect.poll(() => sent(page)).toBe("你好");
  await compose("pinyin");
  await expect(page.locator(".composition-view.active")).toHaveText("pinyin");
  const restore = await interrupt(page);
  await expect(input).not.toBeEditable();
  await expect(input).toHaveValue("");
  await expect(page.locator(".composition-view.active")).toHaveCount(0);
  await page.locator(".xterm-screen").click();
  await page.keyboard.type("offline");
  await restore();
  await expect(input).toBeEditable();
  await expect(input).toBeFocused();
  await page.keyboard.press("x");
  await compose("chonglian");
  await commit("重连");
  await expect.poll(() => sent(page)).toBe("你好x重连");
  await page.keyboard.press("Enter");
  await expect.poll(() => received(page)).toContain("你好x重连");
  await page.keyboard.press("Control+Shift+f");
  const search = page.getByLabel("搜索内容");
  await search.fill("中文查询");
  const again = await interrupt(page);
  await again();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("中文查询");
  await search.press("Escape");
  await page.locator(".xterm-screen").click({ button: "right" });
  await page.getByRole("menuitem", { name: "恢复键盘输入" }).click();
  await expect(input).toBeFocused();
  await compose("shuru");
  await commit("输入");
  await expect.poll(() => sent(page)).toBe("你好x重连\r输入");
});

test("manual SSH reconnect reuses the pinned tab and common controls return keyboard focus", async ({
  page,
  context,
  app,
}) => {
  const host = await createHost(context.request, app, "手动重连");
  const old = await connectHost(context.request, app, host.id);
  await page.goto(app.url + "/?node=" + host.id);
  await expect.poll(() => received(page)).toContain(" $ ");
  const tab = page.getByRole("tab", { name: "手动重连", exact: true });
  await tab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "固定标签", exact: true }).click();
  await page.locator(".xterm-screen").click();
  const before = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("sshx.views.v2")!),
  );
  expect(before.ids[0]).toBe(old.id);
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  const reconnect = page.getByRole("button", { name: "重新连接", exact: true });
  await reconnect.click();
  await expect(reconnect).toBeHidden();
  await expect(tab).toHaveCount(1);
  await expect(page.getByLabel("取消固定 手动重连")).toBeVisible();
  const input = page.locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  const views = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("sshx.views.v2")!),
  );
  expect(views.ids).toEqual([views.active, ...before.ids.slice(1)]);
  expect(views.active).not.toBe(old.id);
  const { compose, commit } = await ime(page);
  await compose("zhongwen");
  await commit("中文");
  await expect.poll(() => sent(page)).toBe("exit\r中文");
  await tab.click();
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "常用命令", exact: true }).click();
  await page.getByRole("button", { name: "关闭常用命令" }).click();
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "文件", exact: true }).click();
  await expect(page.getByLabel("远端目录")).toHaveValue(/\/remote$/);
  await page.getByRole("button", { name: "收起文件面板", exact: true }).click();
  await expect(input).toBeFocused();
  await compose("shuru");
  await commit("输入");
  await page.keyboard.press("Enter");
  await expect.poll(() => received(page)).toContain("中文输入");
});

test("split reconnect keeps the active pane and discards pending clipboard reads", async ({
  page,
  context,
  app,
}) => {
  const ids = [];
  for (const name of ["左侧", "右侧"]) {
    const host = await createHost(context.request, app, name);
    ids.push((await connectHost(context.request, app, host.id)).id);
  }
  await page.addInitScript(
    (ids) =>
      localStorage.setItem(
        "sshx.views.v2",
        JSON.stringify({ ids, active: ids[0] }),
      ),
    ids,
  );
  await page.goto(app.url);
  await page.getByRole("button", { name: "分屏", exact: true }).click();
  const right = page.getByRole("region", { name: "终端窗格 右侧" });
  await right.locator(".xterm-screen").click({ button: "right" });
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () =>
          new Promise((resolve) => {
            (window as any).resolvePaste = resolve;
          }),
      },
    }),
  );
  await page.getByRole("menuitem", { name: "粘贴", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof (window as any).resolvePaste))
    .toBe("function");
  const restore = await interrupt(page);
  await expect(
    page.getByText("终端重连中，输入已暂停", { exact: true }),
  ).toHaveCount(2);
  await restore();
  await expect(right.locator(".xterm-helper-textarea")).toBeFocused();
  await page.evaluate(() => (window as any).resolvePaste("STALE"));
  const { compose, commit } = await ime(page);
  await compose("you");
  await commit("右");
  await expect.poll(() => sent(page)).toBe("右");
  await expect(right).toHaveAttribute("data-focused", "true");
});

test("split sessions keep the correct input channel through repeated reconnects and resizes", async ({
  context,
  app,
  page,
}) => {
  const ids = [];
  for (const name of ["后台", "工作", "对照"]) {
    const h = await createHost(context.request, app, name);
    ids.push((await connectHost(context.request, app, h.id)).id);
  }
  await page.addInitScript(
    (ids) =>
      localStorage.setItem(
        "sshx.views.v2",
        JSON.stringify({ ids, active: ids[1] }),
      ),
    ids,
  );
  await page.goto(app.url);
  await page.getByRole("button", { name: "分屏", exact: true }).click();
  await page
    .getByRole("region", { name: "终端窗格 后台" })
    .locator(".xterm-screen")
    .click();
  await page.getByRole("tab", { name: "对照", exact: true }).click();
  const left = page.getByRole("region", { name: "终端窗格 工作" });
  const right = page.getByRole("region", { name: "终端窗格 对照" });
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await left.locator(".xterm-screen").click();
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  const reconnect = page.getByRole("button", { name: "重新连接", exact: true });
  await reconnect.click();
  await expect(reconnect).toBeHidden();
  await expect(left.locator(".xterm-helper-textarea")).toBeFocused();
  await expect(right).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(3);
  const replacement = await page.evaluate(
    () => JSON.parse(localStorage.getItem("sshx.views.v2")!).active,
  );
  expect(replacement).toBeTruthy();
  expect(ids).not.toContain(replacement);
  const { compose, commit } = await ime(page);
  let data = await sent(page);
  const rounds = Number(process.env.SSHX_STABILITY_ROUNDS ?? 4);
  expect(Number.isSafeInteger(rounds) && rounds >= 2 && rounds <= 500).toBe(
    true,
  );
  test.setTimeout(45000 + rounds * 4000);
  for (let i = 1; i <= rounds; i++) {
    await page.setViewportSize(
      i % 2 ? { width: 1100, height: 700 } : { width: 1440, height: 900 },
    );
    const pane = i % 2 ? right : left;
    await pane.locator(".xterm-screen").click();
    await compose("shangci");
    const restore = await interrupt(page);
    await expect(
      page.getByText("终端重连中，输入已暂停", { exact: true }),
    ).toHaveCount(2);

    await restore();
    await expect(pane.locator(".xterm-helper-textarea")).toBeFocused();
    await compose("zhongwen");
    await commit("中文" + i);
    data = (data + "中文" + i).slice(-4000);
    await expect.poll(() => sent(page)).toBe(data);
    const destination = await page.evaluate(() => {
      const trace = (window as any).__sshxTest;
      return trace.controls
        .map((s: string) => JSON.parse(s))
        .reverse()
        .find((m: any) => m.channelId === trace.lastInputChannel)?.sessionId;
    });
    expect(destination).toBe(i % 2 ? ids[2] : replacement);
    if (i % 10 === 0) console.log("Verified reconnects", i);
  }
  await left.locator(".xterm-screen").click();
  await page.getByRole("button", { name: "常用命令", exact: true }).click();
  await page.getByLabel("命令名称").fill("临时测试");
  const resume = await interrupt(page);
  await resume();
  await expect(page.getByLabel("命令名称")).toBeFocused();
  await expect(page.getByLabel("命令名称")).toHaveValue("临时测试");
  await page.keyboard.press("Escape");
  await expect(left.locator(".xterm-helper-textarea")).toBeFocused();
  await left.locator(".xterm-screen").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  await page.getByRole("menuitem", { name: "恢复键盘输入" }).click();
  await expect(left.locator(".xterm-helper-textarea")).toBeFocused();
  expect(await sent(page)).toBe(data);
});

test("TUI redraws and IME candidate keys never forward unfinished pinyin", async ({
  page,
  context,
  app,
}) => {
  const host = await createHost(context.request, app, "交互终端");
  await connectHost(context.request, app, host.id);
  await page.goto(app.url + "/?node=" + host.id);
  await expect.poll(() => received(page)).toContain(" $ ");
  const input = page.locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  // Use the terminal modes of interactive programs, including focus reporting.
  const redraw = (data: string) =>
    page.evaluate(async (text) => {
      const state = (window as any).__sshxTest;
      const { channelId } = JSON.parse(state.controls.at(-1));
      const frame = new TextEncoder().encode(
        String.fromCharCode(channelId) + text,
      );
      state.sockets
        .at(-1)
        .dispatchEvent(new MessageEvent("message", { data: frame.buffer }));
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    }, data);
  await redraw("\x1b[?1049h\x1b[?1004h\x1b[?2004h\x1b[2J\x1b[5;1H中\x1b[5;2H");
  // A redraw may put the cursor on the trailing cell of a wide character.
  const anchor = await input.boundingBox();
  expect(anchor!.width).toBeGreaterThan(0);
  await redraw("\x1b[8;3H");
  const { compose, commit } = await ime(page);
  const before = await sent(page);
  await compose("zhongwen");
  await redraw("\x1b[?25l\x1b[2;2Hworking\x1b[8;3H\x1b[?25h");
  await expect(page.locator(".composition-view.active")).toHaveText("zhongwen");
  // Some IMEs mark a candidate key as composing with a regular keyCode.
  for (const [key, keyCode] of [
    ["ArrowDown", 40],
    ["Space", 32],
    ["Enter", 13],
  ] as const) {
    await input.dispatchEvent("keydown", {
      key: key === "Space" ? " " : key,
      code: key,
      keyCode,
      isComposing: true,
    });
    await expect(page.locator(".composition-view.active")).toHaveText(
      "zhongwen",
    );
    expect(await sent(page)).toBe(before);
  }
  await commit("中文");
  await expect.poll(() => sent(page)).toBe(before + "中文");
  await page.keyboard.press("Enter");
  await expect.poll(() => sent(page)).toBe(before + "中文\r");
});

test("local Chinese input preserves drafts and inserts once without submitting", async ({
  context,
  page,
  app,
}, info) => {
  const host = await createHost(context.request, app, "输入测试");
  await connectHost(context.request, app, host.id);
  await page.goto(app.url + "/?node=" + host.id);
  await expect.poll(() => received(page)).toContain(" $ ");
  const before = await sent(page);
  const input = page.locator(".xterm-helper-textarea");
  const dialog = page.getByRole("dialog", { name: "中文输入" });
  const text = dialog.getByLabel("待插入文本");
  const insert = dialog.getByRole("button", { name: "插入终端" });
  await page.getByRole("button", { name: "中文输入", exact: true }).click();
  await expect(text).toBeFocused();
  const { compose, commit } = await ime(page);
  await compose("zhongwen");
  await expect(insert).toBeDisabled();
  await commit("中文");
  await expect(text).toHaveValue("中文");
  await expect(insert).toBeEnabled();
  await text.press("Enter");
  await expect(insert).toBeDisabled();
  await text.fill("测试\u001b[31m");
  await expect(insert).toBeDisabled();
  await text.fill("中文与 English");
  const resume = await interrupt(page);
  await expect(insert).toBeDisabled();
  await resume();
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("中文与 English");
  expect(await sent(page)).toBe(before);
  await page.screenshot({ path: info.outputPath("local-chinese-input.png") });
  await insert.click();
  await expect(input).toBeFocused();
  await expect.poll(() => sent(page)).toBe(before + "中文与 English");
  await page.locator(".xterm-screen").click({ button: "right" });
  await page.getByRole("menuitem", { name: "中文输入", exact: true }).click();
  await expect(text).toHaveValue("");
  await text.fill("不发送");
  await text.press("Escape");
  await expect(input).toBeFocused();
  expect(await sent(page)).toBe(before + "中文与 English");
});
