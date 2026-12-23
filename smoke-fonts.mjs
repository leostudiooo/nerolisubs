// Run against the production preview on localhost with a clean Chrome profile.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  await page.addInitScript(() => {
    localStorage.removeItem("nerolisubs.intro.v1");
    window.FontFace = new Proxy(FontFace, {
      construct(C, args) {
        if (args[0] === "Probe")
          args[1] = 'local("NeroliSubs Missing Test Font")';
        return new C(...args);
      },
    });
  });
  async function check() {
    await page.getByRole("button", { name: "J / K 交替打轴" }).click();
    const frame = page.frameLocator(".preview iframe");
    await frame.locator(".lyric-zh").nth(1).waitFor();
    await page.getByRole("button", { name: "暂停演示" }).click();
    await page.waitForFunction(() =>
      document
        .querySelector(".preview iframe")
        ?.contentDocument?.querySelector("#fonts")
        ?.textContent.includes("data:font/woff2"),
    );
    await frame.locator("#stage").evaluate(async (el) => {
      const doc = el.ownerDocument;
      await doc.fonts.ready;
      for (const name of ["Source Serif 4", "Source Han Serif SC Medium"]) {
        if (
          ![...doc.fonts].some(
            (f) => f.family.includes(name) && f.status === "loaded",
          )
        )
          throw Error(name);
      }
    });
    assert.equal(await page.locator(".font-status").count(), 0);
  }
  await page.goto(process.env.NEROLI_URL ?? "http://localhost:4173");
  await check();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  assert.ok(
    await page.evaluate(
      async () =>
        (await (await caches.open("neroli-fonts-v1")).keys()).length > 1,
    ),
  );
  await page.context().setOffline(true);
  await page.reload();
  await check();
} finally {
  await browser.close();
}
