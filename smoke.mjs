import { unpackProject } from "./src/archive.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
const dir = fs.mkdtempSync(tmpdir() + "/nerolisubs-smoke-");
execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "sine=duration=8",
  "-ac",
  "2",
  dir + "/sample.wav",
]);
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
const page = await browser.newPage();
page.setDefaultTimeout(4000);
page.on("pageerror", (err) => console.error(err.message));
try {
  await page.goto(process.env.NEROLI_URL ?? "http://127.0.0.1:5178", {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "J / K 交替打轴" }).click();
  const slide = page.frameLocator(".preview iframe");
  await slide.locator(".lyric-couple").nth(1).waitFor();
  assert.equal(await slide.locator(".lyric-en").count(), 2);
  assert.equal(await slide.locator(".lyric-zh").count(), 2);
  assert.equal(await page.locator(".clip.ghost").count(), 1);
  await page.getByRole("button", { name: "开始打轴" }).click();
  await page.locator(".preview").waitFor({ state: "detached" });
  const file = page.locator("input[type=file]");
  await file.setInputFiles(dir + "/sample.wav");
  await page.locator('.qc[title="音频质检"]').waitFor();
  await page.waitForFunction(() =>
    document.querySelector("em")?.innerText.includes("08.000"),
  );
  await page.locator("nav button").nth(1).click();
  await page.locator('[title="添加字幕"]').click();
  await page.getByText("标题页", { exact: true }).click();
  await page.waitForFunction(
    () => document.activeElement.placeholder === "中文标题",
  );
  await page.getByPlaceholder("中文标题").fill("开场");
  assert.equal(
    await page.locator(".times input").nth(1).inputValue(),
    "00:00:03.000",
  );
  await page.locator('[title="删除字幕"]').click();
  await page.locator("nav button").first().click();
  await file.setInputFiles(dir + "/sample.wav");
  await page.locator('.qc[title="音频质检"]').waitFor();
  await page.locator(".qc").waitFor();
  await page.locator(".draft").fill("第一句\n第二句\n第三句");

  const draft = page.locator(".draft");
  const preview = async () =>
    (
      await page.frameLocator(".preview iframe").locator("#stage").innerText()
    ).replace(/\s/g, "");
  await draft.evaluate((el) => {
    el.setSelectionRange(0, 7);
    el.dispatchEvent(new Event("select"));
  });
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Control+g");
  await page.keyboard.press("Escape");
  const items = page.locator(".item");
  assert.equal(await items.count(), 2);
  await items.first().click();
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Meta+Shift+g");
  assert.equal(await items.count(), 3);
  await items.first().click();
  await items.nth(1).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Meta+g");
  assert.equal(await items.count(), 2);
  await page.keyboard.press("Control+Shift+g");
  assert.equal(await items.count(), 3);
  await page.keyboard.down("j");
  await page.waitForFunction(
    () =>
      document.querySelector("code").innerText.slice(0, 12) >= "00:00:00.500",
  );
  await page.keyboard.down("k");
  await page.keyboard.up("j");
  await page.waitForFunction(
    () =>
      document.querySelector("code").innerText.slice(0, 12) >= "00:00:01.000",
  );
  await page.keyboard.up("k");
  await page.keyboard.press("Space");
  assert.equal(await page.locator(".clip").count(), 2);
  const rect = await page.locator(".track canvas").boundingBox();
  await page.mouse.move(200, rect.y + 30);
  await page.mouse.down();
  await page.mouse.move(350, rect.y + 30, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.locator(".clip").count(), 3);

  await page.locator("nav button").nth(1).click();
  await items.first().click();
  await items.nth(1).click({ modifiers: ["Shift"] });
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Meta+g");
  assert.equal(await items.count(), 2);
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Control+Shift+g");
  assert.equal(await items.count(), 3);
  await items.last().click();
  assert.equal(await preview(), "第三句");
  await page.locator(".track canvas").click({ position: { x: 12, y: 20 } });
  assert.equal(await preview(), "第一句");
  await page.locator('[title="语言与设置"]').click();
  await page.getByText("完成", { exact: true }).click();
  await page.getByText("导出", { exact: true }).click();
  const promise = page.waitForEvent("download");
  await page.getByText("NeroliSubs 工程").click();
  await (await promise).saveAs(dir + "/sample.nsubs");
  const data = unpackProject(fs.readFileSync(dir + "/sample.nsubs"));
  assert.equal(data.slides[0].end, data.slides[1].start);
  assert.equal(data.slides[2].end - data.slides[2].start, 2);
  await file.setInputFiles({
    name: "demo.lrc",
    mimeType: "text/plain",
    buffer: Buffer.from("[00:00.00]Hello\n[00:06.00]World"),
  });
  await page.waitForFunction(
    () => document.querySelectorAll(".clip").length === 2,
  );
  await page.locator(".clip").first().click();
  assert.equal(
    await page.locator(".times input").nth(1).inputValue(),
    "00:00:05.000",
  );

  await page.keyboard.press("Escape");
  await page.locator("nav button").first().click();
  await page.locator('[title="编辑文稿"]').click();
  await draft.fill("一\n二\n三");
  await draft.evaluate((el) => {
    el.setSelectionRange(0, 3);
    el.dispatchEvent(new Event("select"));
  });
  await page.keyboard.press("Meta+g");
  await page.keyboard.press("Escape");
  const start = await page.locator("footer code").innerText();
  await page.keyboard.down("j");
  await page.waitForFunction((initial) => {
    const ms = (value) => Number(value.slice(6, 12));
    return (
      ms(document.querySelector("footer code").innerText) >= ms(initial) + 0.25
    );
  }, start);
  await page.keyboard.up("j");
  await page.keyboard.press("Space");
  assert.equal(await items.count(), 1);
  assert.ok((await items.first().innerText()).includes("三"));
  assert.ok(
    (await page.locator(".clip").allTextContents()).some((t) =>
      t.includes("一\n二"),
    ),
  );
  await file.setInputFiles([
    {
      name: "sample.wav",
      mimeType: "audio/wav",
      buffer: fs.readFileSync(dir + "/sample.wav"),
    },
    {
      name: "intro.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          slides: [{ type: "title", start: 0, end: 1, titleZh: "已有标题" }],
        }),
      ),
    },
  ]);
  await page.locator('.qc[title="音频质检"]').waitFor();
  await page.locator(".clip").first().click();
  await page.getByPlaceholder("中文标题").waitFor();
  assert.equal(
    await page.getByPlaceholder("中文标题").inputValue(),
    "已有标题",
  );
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.locator('[title="删除字幕"]').click();
  await page.locator("nav button").nth(1).click();
  await page.locator('[title="添加字幕"]').click();
  await page.getByText("空白页", { exact: true }).click();
  await page.locator(".clip").filter({ hasText: "空白页" }).waitFor();
} finally {
  await page.screenshot({ path: dir + "/sample.png" });
  await browser.close();
}
