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
  await page.locator('.qc[data-state="report"]').waitFor();
  await page.waitForFunction(() =>
    document.querySelector("em")?.innerText.includes("08.000"),
  );
  const ruler = await page.locator(".ruler").boundingBox();
  const clock = page.locator("code:has(em)");
  const initialTime = await clock.innerText();
  const wave = await page.locator(".track canvas").boundingBox();
  await page.mouse.move(wave.x + 70, wave.y + 20);
  await page.mouse.down();
  const pressedTime = await clock.innerText();
  assert.notEqual(pressedTime, initialTime);
  for (const x of [600, 150]) {
    await page.mouse.move(x, ruler.y / 2, { steps: 10 });
    assert.notEqual(await clock.innerText(), pressedTime);
    assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);
  }
  await page.mouse.up();
  assert.notEqual(await clock.innerText(), initialTime);
  assert.equal(await page.locator(".clip").count(), 0);
  await page.mouse.click(ruler.x, ruler.y + 5);
  assert.equal(await clock.innerText(), initialTime);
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
  await page.locator('.qc[data-state="report"]').waitFor();
  await page.locator(".qc").waitFor();
  await page.locator(".draft").fill("第一句\n第二句\n第三句");

  const draft = page.locator(".draft");
  await draft.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
  assert.ok(
    await draft.evaluate(
      (el) => el.selectionStart === 0 && el.selectionEnd === el.value.length,
    ),
  );
  const preview = async () =>
    (
      await page.frameLocator(".preview iframe").locator("#stage").innerText()
    ).replace(/\s/g, "");
  await draft.evaluate((el) => {
    el.setSelectionRange(0, 7);
    el.dispatchEvent(new Event("select"));
  });
  await page
    .frameLocator(".preview iframe")
    .getByText("第二句", { exact: true })
    .waitFor({ timeout: 30000 });
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Control+g");
  await page.keyboard.press("Escape");
  const items = page.locator(".item");
  assert.equal(await items.count(), 2);
  await page.keyboard.press("Control+a");
  assert.equal(await page.locator(".item.current").count(), 2);
  assert.ok(await page.evaluate(() => getSelection().isCollapsed));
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
  await items.first().click();
  await items.last().click({ modifiers: ["Meta"] });
  assert.equal(await page.locator(".item.current").count(), 2);
  const rejectDisjointGroup = async () => {
    const before = await items.allTextContents();
    assert.equal(
      await page.getByRole("button", { name: "分组", exact: true }).count(),
      0,
    );
    await page.keyboard.press("Meta+g");
    assert.deepEqual(await items.allTextContents(), before);
    assert.equal(await page.locator(".item.current").count(), 2);
  };
  await rejectDisjointGroup();
  await page.keyboard.press("Backspace");
  assert.equal(await items.count(), 1);
  assert.ok((await items.first().innerText()).includes("第二句"));
  assert.equal(await page.locator(".item.current").count(), 1);
  await page.keyboard.press("Backspace");
  assert.equal(await items.count(), 0);
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  assert.equal(await items.count(), 3);
  await items.nth(1).click();
  await page.keyboard.press("Control+Shift+a");
  assert.equal(await page.locator(".item.current").count(), 2);
  assert.equal(
    await items.nth(1).evaluate((el) => el.classList.contains("current")),
    false,
  );
  await page.keyboard.press("Control+Shift+a");
  assert.equal(await page.locator(".item.current").count(), 1);
  await page.getByRole("button", { name: "画轴", exact: true }).click();
  const hint = page.locator(".next-cue");
  await page.mouse.move(wave.x + 140, wave.y + 40);
  await hint.waitFor({ timeout: 3000 });
  const hintBox = await hint.boundingBox();
  assert.ok(hintBox.y + hintBox.height < wave.y + 40);
  assert.equal(await hint.innerText(), "第一句");
  await page.mouse.down();
  await page.mouse.move(wave.x + 210, wave.y + 40, { steps: 5 });
  assert.equal(await hint.innerText(), "第一句");
  await page.mouse.up();
  await page.waitForFunction(
    () => document.querySelector(".next-cue")?.innerText === "第二句",
    null,
    { timeout: 3000 },
  );
  await page.keyboard.press("Meta+z");
  await page.getByRole("button", { name: "框选", exact: true }).click();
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
  await page.getByRole("button", { name: "画轴", exact: true }).click();
  await page.mouse.move(200, rect.y + 30);
  await page.mouse.down();
  await page.mouse.move(350, rect.y + 30, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "框选", exact: true }).click();
  assert.equal(await page.locator(".clip").count(), 3);

  const track = await page.locator(".lane").boundingBox();
  const clips = page.locator(".clip");
  const clipBox = await clips.first().boundingBox();
  assert.ok(clipBox.y - track.y >= 20);
  assert.ok(track.y + track.height - clipBox.y - clipBox.height >= 20);
  await clips.last().click();
  const beforeShift = await clock.innerText();
  await clips.first().click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".clip.selected").count(), 3);
  await clips.nth(1).click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".clip.selected").count(), 2);
  assert.equal(await preview(), "第二句第三句");
  assert.equal(await clock.innerText(), beforeShift);
  assert.equal(await page.locator(".cue-editor").count(), 0);
  await clips.first().click();
  await clips.nth(1).click({ modifiers: ["Shift"] });
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Meta+g");
  assert.equal(await clips.count(), 2);
  await page.keyboard.press("Meta+Shift+g");
  assert.equal(await clips.count(), 3);
  const times = await clock.innerText();
  for (const [from, to, modifier] of [
    [130, 0],
    [0, 130],
    [15, 130, "Meta"],
    [15, 130, "Control"],
  ]) {
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move(
      track.x + from,
      track.y + (modifier ? 44 : from ? 15 : track.height - 15),
    );
    await page.mouse.down();
    await page.mouse.move(track.x + to, track.y + 30, { steps: 6 });
    assert.equal(await page.locator(".marquee").count(), 1);
    assert.equal(await page.locator(".clip.selected").count(), 2);
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
    assert.equal(await page.locator(".item.current").count(), 2);
    assert.equal(await clock.innerText(), times);
    assert.equal(await preview(), "第一句第二句");
    await page.keyboard.press("Meta+g");
    assert.equal(await items.count(), 2);
    await page.getByRole("button", { name: "解组", exact: true }).click();
    assert.equal(await items.count(), 3);
  }
  await items.first().click();
  await items.last().click({ modifiers: ["Meta"] });
  await rejectDisjointGroup();
  await items.first().click();
  await items.nth(1).click({ modifiers: ["Shift"] });
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Meta+g");
  assert.equal(await items.count(), 2);
  assert.equal(await preview(), "第一句第二句");
  await page.keyboard.press("Control+Shift+g");
  assert.equal(await items.count(), 3);
  await page.keyboard.press("Delete");
  assert.equal(await clips.count(), 1);
  assert.equal(await page.locator(".clip.selected").count(), 1);
  await page.keyboard.press("Backspace");
  assert.equal(await clips.count(), 0);
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  assert.equal(await clips.count(), 3);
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
  assert.equal(await page.locator(".cue-editor").count(), 0);
  await page.locator(".clip").first().dblclick();
  assert.equal(
    await page.locator(".times input").nth(1).inputValue(),
    "00:00:05.000",
  );

  await page.keyboard.press("Escape");
  await page.locator("nav button").first().click();
  if (!(await draft.count())) await page.locator('[title="编辑文稿"]').click();
  await draft.fill("一\n二\n三\n四\n五");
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
  assert.equal(await items.count(), 3);
  assert.ok((await items.first().innerText()).includes("三"));
  assert.equal(await page.locator(".item.current").count(), 1);
  assert.equal(await page.locator(".clip.selected").count(), 0);
  await items.last().click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".item.current").count(), 3);
  await items.first().click({ modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  assert.equal(await page.locator(".item.current span").textContent(), "四");
  assert.equal(await clips.count(), 3);
  await page.keyboard.press("Meta+z");
  await items.first().click();
  await items.first().click({ modifiers: ["Meta"] });
  assert.equal(await page.locator(".item.current").count(), 0);
  await page.keyboard.press("Delete");
  assert.equal(await items.count(), 3);
  await items.first().click();
  await items.last().click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".item.current").count(), 3);
  await items.nth(1).click({ modifiers: ["Shift"] });
  assert.equal(await page.locator(".item.current").count(), 2);
  await page.keyboard.press("Meta+g");
  await page.waitForFunction(
    () => document.querySelectorAll(".item").length === 2,
  );
  assert.equal(await items.first().locator("span").textContent(), "三\n四");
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
  await page.getByRole("button", { name: "不保存", exact: true }).click();
  await page.locator('.qc[data-state="report"]').waitFor();
  await page.locator(".clip").first().click();
  assert.equal(await page.locator(".cue-editor").count(), 0);
  await page.locator(".clip").first().dblclick();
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
  const lane = page.locator(".lane");
  for (const [x, kind, label, text] of [
    [450, "标题页", "中文标题", "第三首"],
    [340, "普通歌词", "中文", "副歌"],
    [285, "标题页", "中文标题", "第二首"],
  ]) {
    await page.locator(".command-list").waitFor({ state: "hidden" });
    await lane.click({ button: "right", position: { x, y: 25 } });
    await page.getByText(kind, { exact: true }).click();
    await page.waitForFunction(
      (name) => document.activeElement.placeholder === name,
      label,
    );
    await page.getByPlaceholder(label, { exact: true }).fill(text);
    await page.waitForFunction(
      (value) =>
        document
          .querySelector(".preview iframe")
          ?.contentDocument?.querySelector("#stage")
          ?.innerText.includes(value),
      text,
    );
  }
  assert.deepEqual(
    (await page.locator(".clip").allTextContents()).map((t) => t.trim()),
    ["空白页", "第二首", "副歌", "第三首"],
  );
  await file.setInputFiles({
    name: "overlap.srt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "1\n00:00:00,000 --> 00:00:03,000\n甲\n\n2\n00:00:02,000 --> 00:00:05,000\n乙",
    ),
  });
  await clips.filter({ hasText: "乙" }).waitFor();
  const edge = await clips.last().locator("i").first().boundingBox();
  await page.mouse.move(edge.x + 4, edge.y + 20);
  await page.mouse.down();
  await page.mouse.move(edge.x + 80, edge.y + 20, { steps: 5 });
  await page.mouse.up();
  assert.equal(await page.locator(".clip.bad").count(), 0);
  assert.equal((await clips.last().boundingBox()).x, edge.x + 74);
  await page.keyboard.press("Meta+z");
  await clips.last().click({ position: { x: 150, y: 20 } });
  const right = await clips.first().locator("i").last().boundingBox();
  const next = await clips.last().boundingBox();
  await page.mouse.move(right.x + 4, right.y + 20);
  await page.mouse.down();
  await page.mouse.move(next.x - 6, right.y + 20, { steps: 8 });
  await page.mouse.up();
  const first = await clips.first().boundingBox();
  assert.equal(first.x + first.width, next.x);
  assert.equal((await clips.last().boundingBox()).x, next.x);
  assert.equal(await page.locator(".clip.bad").count(), 0);
  await clips.first().dblclick();
  assert.equal(
    await page.locator(".times input").nth(1).inputValue(),
    "00:00:02.000",
  );
  await page.keyboard.press("Escape");
  await file.setInputFiles({
    name: "move.srt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n\n3\n00:00:05,000 --> 00:00:06,000\nC",
    ),
  });
  await clips.filter({ hasText: "C" }).waitFor();
  const positions = () =>
    clips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));
  const original = await positions();
  await clips.first().click();
  await clips.nth(1).click({ modifiers: ["Shift"] });
  const grab = await clips.nth(1).boundingBox();
  await page.mouse.move(grab.x + 30, grab.y + 20);
  await page.mouse.down();
  await page.mouse.move(grab.x + 100, grab.y + 20, { steps: 5 });
  const snapped = [original[0] + 75, original[1] + 75, original[2]];
  assert.deepEqual(await positions(), snapped);
  await page.mouse.up();
  assert.deepEqual(await positions(), snapped);
  assert.equal(await page.locator(".clip.selected").count(), 2);
  await page.keyboard.press("Meta+z");
  assert.deepEqual(await positions(), original);
  await items.first().click();
  await items.last().click({ modifiers: ["Meta"] });
  await page.mouse.move(original[0] + 30, grab.y + 20);
  await page.mouse.down();
  await page.mouse.move(original[0] + 60, grab.y + 20, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await positions(), [
    original[0] + 30,
    original[1],
    original[2] + 30,
  ]);
  console.log("Batch move passed");
  await page.locator("nav button").first().click();
  await clips.first().click();
  await page.keyboard.press("Meta+a");
  assert.equal(await page.locator(".clip.selected").count(), 3);
  assert.ok(await page.evaluate(() => getSelection().isCollapsed));
  await page.keyboard.press("Delete");
  assert.equal(await clips.count(), 0);
  await page.keyboard.press("Meta+z");
  assert.equal(await clips.count(), 3);
  await clips.first().click();
  await page.keyboard.press("Meta+Shift+a");
  assert.deepEqual(await page.locator(".clip.selected").allInnerTexts(), [
    "B",
    "C",
  ]);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Meta+Shift+a");
  assert.equal(await page.locator(".clip.selected").count(), 0);
  const beforeToggle = await clock.innerText();
  await page.keyboard.press("Meta+a");
  await clips.nth(1).click({ modifiers: ["Meta"] });
  assert.deepEqual(await page.locator(".clip.selected").allInnerTexts(), [
    "A",
    "C",
  ]);
  assert.equal(await page.locator(".item.current").count(), 2);
  await clips.first().click({ modifiers: ["Control"] });
  assert.deepEqual(await page.locator(".clip.selected").allInnerTexts(), ["C"]);
  await clips.nth(1).click({ modifiers: ["Meta"] });
  assert.deepEqual(await page.locator(".clip.selected").allInnerTexts(), [
    "B",
    "C",
  ]);
  assert.equal(await clock.innerText(), beforeToggle);
  console.log("Select all, invert and individual toggle passed");
} finally {
  await page.screenshot({ path: dir + "/sample.png" });
  await browser.close();
}
