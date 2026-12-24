import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ serviceWorkers: "block" });
  p.setDefaultTimeout(10000);
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  await p.route("**/ffmpeg-core.wasm", (route) => route.abort());
  await p.route("**/qc-*.wasm.bin", async (route) => {
    await gate;
    await route.continue();
  });
  await p.goto(process.env.NEROLI_URL || "http://127.0.0.1:5178");
  const wav = execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=4",
    "-f",
    "wav",
    "pipe:1",
  ]);
  const at = wav.indexOf("data") + 4;
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - at - 4, at);
  const input = p.locator("input[type=file]").first();
  const sound = { name: "short.wav", mimeType: "audio/wav", buffer: wav };
  await p.locator(".draft").fill("保留文稿");
  await input.setInputFiles(sound);
  const stage = p.locator("#audio-stage");
  await stage.waitFor();
  assert.equal(await stage.innerText(), "正在质检");
  await p.keyboard.press("Escape");
  await p.mouse.click(8, 8);
  await p.keyboard.press("Control+z");
  await input.setInputFiles({
    name: "other.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("不应导入"),
  });
  assert.ok(await stage.isVisible());
  assert.equal(await p.locator("main[inert]").count(), 1);
  assert.deepEqual(await p.locator(".items .item span").allTextContents(), [
    "保留文稿",
  ]);
  if (process.env.DIALOG_CAPTURE)
    await p.screenshot({ path: "output/import-check/block.png" });
  for (const confirm of [false, true]) {
    p.once("dialog", (d) => (confirm ? d.accept() : d.dismiss()));
    await p.getByTitle("取消音频处理").click();
    if (!confirm) assert.ok(await stage.isVisible());
  }
  await stage.waitFor({ state: "detached" });
  assert.equal(await p.locator("main[inert]").count(), 0);
  await input.setInputFiles(sound);
  await stage.waitFor();
  resume();
  await p.locator('.qc[data-state="report"]').waitFor();
  assert.equal(await stage.count(), 0);
  assert.equal(await p.locator("main[inert]").count(), 0);
  console.log("QC block, cancel, retry and release passed");
} finally {
  await browser.close();
}
