import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const dir = mkdtempSync(tmpdir() + "/neroli-background-");
const track = dir + "/长音频.MP3";
const b = await chromium.launch({ channel: "chrome" });
try {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=900",
    "-ac",
    "2",
    "-b:a",
    "256k",
    track,
  ]);
  const p = await b.newPage();
  p.on("pageerror", console.error);
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  await p.goto(process.env.NEROLI_URL || "http://127.0.0.1:5178");
  const input = p.locator("input[type=file]").first(),
    play = p.locator('[title="播放 / 暂停"]'),
    exp = p.locator('[aria-label="导出"]'),
    qc = p.locator(".qc");
  await input.setInputFiles(track);
  await p.getByText("长音频.MP3", { exact: true }).waitFor();
  await play.click();
  await p.locator(".draft").fill("甲\n乙");
  assert.ok(await exp.isDisabled());
  await p.locator('.qc[aria-label*="转码"]').waitFor({ timeout: 90000 });
  await input.setInputFiles(track);
  await p.keyboard.press("Escape");
  await p.locator('.qc[aria-label*="等待暂停"]').waitFor({ timeout: 150000 });
  assert.ok(await exp.isDisabled());
  assert.equal(await p.locator(".filename").innerText(), "长音频.MP3");
  const pos = () => p.locator("footer code").first().innerText();
  const before = await pos();
  console.log("before pause", before);
  await play.click();
  await p.getByText("长音频.fixed.m4a", { exact: true }).waitFor();
  await p.waitForTimeout(300);
  console.log("after pause", await pos(), await qc.innerText());
  assert.ok(await exp.isEnabled());
  assert.ok(!(await pos()).startsWith("00:00:00."));
  await input.setInputFiles(track);
  p.once("dialog", (d) => d.accept());
  await p.locator('[title="取消音频处理"]').click();
  await p.locator('[data-state="report"]').waitFor();
  await input.setInputFiles({
    name: "broken.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.from("broken"),
  });
  await p.getByText(/质检失败/).waitFor();
  assert.equal(await p.locator(".filename").innerText(), "长音频.fixed.m4a");
  assert.ok(await exp.isEnabled());
  assert.deepEqual(await p.locator(".items .item span").allTextContents(), [
    "甲",
    "乙",
  ]);
  assert.equal(await p.locator(".v-dialog").count(), 0);
} finally {
  await b.close();
  rmSync(dir, { recursive: true });
}
