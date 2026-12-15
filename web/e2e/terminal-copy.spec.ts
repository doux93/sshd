import {
  test,
  expect,
  loginAPI,
  createHost,
  connectHost,
  watchSockets,
} from "./fixtures";

test.use({ serverGroup: "terminal-copy" });
for (const mouse of [0, 1000, 1003]) {
  test(`terminal copy with mouse reporting ${mouse || "off"}`, async ({
    app,
    context,
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop", "Desktop context menu");
    await loginAPI(context.request, app);
    const host = await createHost(context.request, app, "复制测试" + mouse);
    await connectHost(context.request, app, host.id);
    await watchSockets(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: app.url,
    });
    await page.goto(app.url + "/?node=" + host.id);
    const screen = page.locator(".xterm-screen");
    await expect(screen).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as any).__sshxTest.received))
      .toContain(" $ ");
    // Deliver deterministic text and DEC mouse modes via the normal terminal channel.
    const { cols, rows } = await page.evaluate(async (mouse) => {
      const state = (window as any).__sshxTest;
      const attach = JSON.parse(state.controls.at(-1));
      const bytes = new TextEncoder().encode(
        String.fromCharCode(attach.channelId) +
          "\x1b[2J\x1b[HCOPY_MARKER  中文文件  end\r\nsecond line" +
          (mouse ? `\x1b[?${mouse}h\x1b[?1006h` : ""),
      );
      state.sockets
        .at(-1)
        .dispatchEvent(new MessageEvent("message", { data: bytes.buffer }));
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return attach;
    }, mouse);
    if (mouse)
      await expect(page.locator(".xterm.enable-mouse-events")).toBeVisible();
    const box = (await screen.boundingBox())!;
    const x = (column: number) => box.x + (column * box.width) / cols;
    const y = box.y + box.height / rows / 2;
    const copy = page.getByRole("menuitem", {
      name: "复制选中内容",
      exact: true,
    });
    const sent = () => page.evaluate(() => (window as any).__sshxTest.sent);
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    if (mouse) await page.keyboard.down("Shift");
    await page.mouse.move(x(0.2), y);
    const before = await sent();
    await page.mouse.down();
    await page.mouse.move(x(21.2), y, { steps: 12 });
    await page.mouse.up();
    if (mouse) await page.keyboard.up("Shift");
    // Move beyond the selection before right-clicking. Neither event may
    // clear the range, forward a click, or substitute the word "end".
    await page.mouse.click(x(24), y, { button: "right" });
    await expect(copy).toBeEnabled();
    await copy.click();
    await expect.poll(clipboard).toBe("COPY_MARKER  中文文件");
    expect(await sent()).toBe(before);

    await page.evaluate(() => navigator.clipboard.writeText("reset"));
    await page.keyboard.press("Control+Shift+c");
    await expect.poll(clipboard).toBe("COPY_MARKER  中文文件");
    expect(await sent()).toBe(before);

    if (mouse) await page.keyboard.down("Shift");
    await page.mouse.click(x(30), y);
    if (mouse) await page.keyboard.up("Shift");
    // A transient word must not leak into the next menu.
    for (const [col, text] of [
      [3, "COPY_MARKER"],
      [16, "中文文件"],
    ] as const) {
      await page.mouse.click(x(col), y, { button: "right" });
      await expect(copy).toBeEnabled();
      if (col === 3) await copy.click();
      else await page.keyboard.press("Control+Shift+c");
      await expect(copy).toBeHidden();
      await expect.poll(clipboard).toBe(text);
    }
    await page.mouse.click(x(32), y, { button: "right" });
    await expect(copy).toBeDisabled();
    await expect(copy).toHaveCSS("opacity", "1");
    // An immediate Enter must not paste clipboard text when Copy is disabled.
    const menu = page.getByRole("menu");
    await expect(menu).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: "粘贴", exact: true }),
    ).toBeFocused();
    await expect(copy).toContainText(mouse ? "按住 Shift 拖选" : "先拖选文字");
    // Mode 1003 should still report normal pointer motion without a selection.
    const afterHover = await sent();
    if (mouse === 1003) expect(afterHover).not.toBe(before);
    else expect(afterHover).toBe(before);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Shift+c");
    expect(await clipboard()).toBe("中文文件");
    await page.keyboard.press("Control+c");
    await expect.poll(sent).toBe(afterHover + "\x03");
    if (mouse) {
      await page.mouse.down();
      await page.mouse.up();
      await expect.poll(sent).not.toBe(afterHover + "\x03");
    }
  });
}
