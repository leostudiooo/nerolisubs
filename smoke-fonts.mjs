// Run against the production preview on localhost with a clean Chrome profile.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  await page.addInitScript(() => {
    localStorage.removeItem("nerolisubs.intro.v1");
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
      for (const name of [
        "Neroli Source Serif 4",
        "Neroli Source Han Serif SC",
      ]) {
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
  const project = await browser.newPage();
  project.setDefaultTimeout(45000);
  await project.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  await project.goto(page.url());
  const requests = [];
  project.on("request", (req) => {
    if (req.url().includes(".woff2")) requests.push(req.url());
  });
  const file = {
    name: "fonts.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        nerolisubs: 1,
        editor: { draft: "冤" },
        slides: [
          { type: "lyric", start: 0, end: 1, lines: [{ zh: "的" }] },
          { type: "title", start: 2, end: 3, titleZh: "翻", cast: "橙" },
          { type: "lyric", start: 4, end: 5, lines: [{ zh: "婦" }] },
        ],
      }),
    ),
  };
  await project.route("**/*.woff2", (route) => route.abort());
  await project.locator("input[type=file]").first().setInputFiles(file);
  const stage = project.frameLocator(".preview iframe");
  await stage.getByText("的").waitFor();
  const loaded = () =>
    project.evaluate(() => {
      const doc = document.querySelector(".preview iframe").contentDocument;
      return [...doc.fonts].filter(
        (f) => f.family.includes("Neroli") && f.status === "loaded",
      ).length;
    });
  await project.getByText("部分字体加载失败", { exact: false }).waitFor();
  const framePixels = () =>
    project.locator(".preview canvas").evaluate((el) => el.toDataURL());
  const before = await framePixels();
  const time = await project.locator("footer code").innerText();
  await project.unroute("**/*.woff2");
  await project.evaluate(() => window.dispatchEvent(new Event("online")));
  await project.waitForFunction((before) => {
    const doc = document.querySelector(".preview iframe").contentDocument;
    return (
      [...doc.fonts].some(
        (f) => f.family.includes("Neroli") && f.status === "loaded",
      ) && document.querySelector(".preview canvas").toDataURL() !== before
    );
  }, before);
  assert.equal(await project.locator("footer code").innerText(), time);
  console.log("Paused frame repainted after font recovery");
  const count = await loaded();
  assert.ok(count >= 4, "Missing title, draft or later cue fonts: " + count);
  const initial = requests.length;
  await project.context().setOffline(true);
  await project.locator("button.item").last().click();
  await stage.getByText("婦").waitFor();
  await project.locator("button.item").nth(1).click();
  await stage.getByText("橙").waitFor();
  await project.locator("nav button").first().click();
  await project.locator(".item").first().click();
  await stage.getByText("冤").waitFor();
  assert.equal(await loaded(), count);
  assert.equal(requests.length, initial);
  console.log("Offline project navigation passed", count);
  await page.context().setOffline(true);
  await page.reload();
  await check();
} finally {
  await browser.close();
}
