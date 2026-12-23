import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text());
  });
  p.on("requestfailed", (r) => console.log(r.url().slice(0, 120), r.failure()));
  p.on("response", (r) => {
    if (/qc-|ffmpeg|worker/.test(r.url()))
      console.log(r.url(), r.status(), r.headers()["content-type"]);
  });
  p.on("pageerror", console.error);
  p.setDefaultTimeout(12000);
  await p.goto(process.env.NEROLI_URL || "http://localhost:5289");
  await p.locator(".tour-panel").waitFor();
  assert.equal(await p.locator(".tour-steps button").count(), 5);
  await p.getByText("开始打轴", { exact: true }).click();
  const wav = execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=3",
    "-ac",
    "2",
    "-ar",
    "44100",
    "-f",
    "wav",
    "-",
  ]);
  await p
    .locator("input[type=file]")
    .setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
  await p.getByText("继续导入", { exact: true }).waitFor();
  await p.locator("summary").click();
  const report = await p.locator(".sheet").innerText();
  console.log(report);
  assert.match(report, /疑似硬切/);
  assert.match(report, /44100 Hz/);
  assert.match(report, /声道相关\s+1.00/);
  assert.match(report, /可自动修复/);
  assert.match(report, /需人工处理/);
  await p.getByText("自动修复并继续", { exact: true }).click();
  await p.getByText("确认继续", { exact: true }).click();
  await p.getByText("跳过", { exact: true }).click();
  assert.match(await p.locator(".filename").innerText(), /fixed.m4a/);
  async function download(button) {
    await p.getByRole("button", { name: "导出", exact: true }).click();
    const pending = p.waitForEvent("download");
    await p.getByRole("button", { name: button }).click();
    return (await pending).path();
  }
  const { readFileSync, writeFileSync } = await import("node:fs");
  const json = await download(/工程 JSON/);
  const project = JSON.parse(readFileSync(json));
  const m4a = json + ".m4a";
  writeFileSync(m4a, Buffer.from(project.audioBase64, "base64"));
  const packetHash = (f) =>
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-i",
      f,
      "-map",
      "0:a",
      "-c",
      "copy",
      "-f",
      "hash",
      "-",
    ]).toString();
  const mp4 = await download(/^MP4 /);
  assert.equal(packetHash(mp4), packetHash(m4a));
  console.log("AAC packets identical");
} finally {
  await b.close();
}
