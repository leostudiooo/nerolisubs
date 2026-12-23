import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const desktop of [false, true]) {
    const p = await browser.newPage();
    p.setDefaultTimeout(12000);
    p.on("pageerror", console.error);
    await p.addInitScript((desktop) => {
      localStorage.setItem("nerolisubs.intro.v1", "seen");
      if (desktop)
        window.__TAURI_INTERNALS__ = {
          invoke: async (cmd, data) => {
            if (cmd === "desktop_info")
              return { version: "1.2.3", os: "macos", arch: "aarch64" };
            if (cmd === "open_github") window.opened = data.path;
          },
        };
    }, desktop);
    let requests = 0;
    await p.route("https://api.github.com/**", (r) => {
      requests++;
      return r.fulfill({
        json: {
          tag_name: "v1.3.0",
          assets: [{ name: "NeroliSubs-1.3.0-macos-aarch64.dmg" }],
        },
      });
    });
    await p.goto(process.env.NEROLI_URL ?? "http://localhost:4173");
    await p.getByTitle("帮助").click();
    await p.getByText("新手教程", { exact: true }).waitFor();
    if (desktop) {
      assert.equal(await p.getByText("下载桌面版", { exact: true }).count(), 0);
      assert.equal(
        await p.getByText("连接 WebMCP", { exact: true }).count(),
        0,
      );
      await p.getByText("获取 1.3.0", { exact: false }).click();
      assert.equal(
        await p.evaluate(() => window.opened),
        "/releases/download/v1.3.0/NeroliSubs-1.3.0-macos-aarch64.dmg",
      );
      await p.getByText("检查更新", { exact: true }).click();
      await p.waitForTimeout(300);
      assert.equal(requests, 2);
    } else {
      assert.equal(requests, 0);
      assert.equal(await p.getByText("检查更新", { exact: true }).count(), 0);
    }
    await p.getByText("关于 NeroliSubs", { exact: true }).click();
    await p.getByText("返回帮助", { exact: true }).click();
    await p.getByText("新手教程", { exact: true }).click();
    await p.locator(".tour-panel").waitFor();
    await p.getByText("开始打轴", { exact: true }).click();
    await p.getByTitle("语言与设置").click();
    await p.getByText("高级设置", { exact: true }).click();
    await p.getByText("使用 Noto Sans SC", { exact: true }).click();
    await p.waitForFunction(() =>
      document.documentElement.hasAttribute("data-unified-ui"),
    );
    console.log({
      desktop,
      requests,
      style: await p
        .locator(".sheet")
        .evaluate((e) => getComputedStyle(e).fontFamily),
    });
    if (!desktop) {
      await p.waitForTimeout(700);
      await p
        .locator(".font-status progress")
        .waitFor({ state: "hidden", timeout: 60000 });
      console.log(
        "ui",
        await p.evaluate(
          () =>
            document.querySelector("style[data-font=ui]").sheet.cssRules.length,
        ),
        await p.locator(".font-status").allTextContents(),
      );
    }
    await p.close();
  }
} finally {
  await browser.close();
}
