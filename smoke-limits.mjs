import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { packProject } from "./src/archive.js";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  await p.addInitScript(() => {
    localStorage.setItem("nerolisubs.intro.v1", "seen");
    window.decodeCount = 0;
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (...args) {
      window.decodeCount++;
      return decode.apply(this, args);
    };
  });
  await p.goto(process.env.NEROLI_URL || "http://127.0.0.1:5178");
  const input = p.locator("input[type=file]").first();
  await p.locator(".draft").fill("保留文稿");
  await input.evaluate((el) => {
    const block = new Blob([new Uint8Array(1024 ** 2)]);
    const file = new File([...Array(256).fill(block), "x"], "big.mp3", {
      type: "audio/mpeg",
    });
    const data = new DataTransfer();
    data.items.add(file);
    el.files = data.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await p.getByText(/256 MiB/).waitFor();
  const audio = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=8000:cl=mono",
      "-t",
      "1802",
      "-b:a",
      "16k",
      "-f",
      "mp3",
      "-",
    ],
    { maxBuffer: 4 * 1024 ** 2 },
  );
  await input.setInputFiles({
    name: "long.mp3",
    mimeType: "audio/mpeg",
    buffer: audio,
  });
  await p.getByText(/long.mp3.*30 分钟/).waitFor();
  const project = packProject(
    {
      nerolisubs: 1,
      audio: "./long.mp3",
      audioType: "audio/mpeg",
      quality: { encodedAAC: true },
      slides: [],
    },
    audio,
  );
  await input.setInputFiles({
    name: "large.nsubs",
    mimeType: "application/zip",
    buffer: Buffer.from(project),
  });
  await p.getByText(/large.nsubs.*30 分钟/).waitFor();
  assert.equal(await p.evaluate(() => window.decodeCount), 0);
  assert.deepEqual(await p.locator(".items .item span").allTextContents(), [
    "保留文稿",
  ]);
  assert.ok(await p.getByLabel("导出", { exact: true }).isEnabled());
  console.log(
    "Rejected oversized file, long MP3 and embedded track before Web Audio decode",
  );
} finally {
  await browser.close();
}
