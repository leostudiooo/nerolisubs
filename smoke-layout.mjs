import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(20000);
  await p.addInitScript(() => {
    localStorage.setItem("nerolisubs.intro.v1", "seen");
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      const result = draw.apply(this, args);
      if (
        args[0] instanceof HTMLCanvasElement ||
        args[0]?.tagName === "CANVAS"
      ) {
        if (this.canvas.matches(".preview canvas"))
          this.canvas.dataset.sourceWidth = args[0].width;
        else if (!this.canvas.isConnected && !window.captured)
          window.captured = this.canvas.toDataURL();
      }
      return result;
    };
  });
  await p.goto(process.env.NEROLI_URL ?? "http://localhost:4173");
  const wav = execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=2",
    "-f",
    "wav",
    "-",
  ]);
  await p.locator("input[type=file]").setInputFiles([
    { name: "song.wav", mimeType: "audio/wav", buffer: wav },
    {
      name: "song.srt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "1\n00:00:00,000 --> 00:00:02,000\nKeep the porch light on till I come home\n为我留一盏灯，等我回家",
      ),
    },
  ]);
  for (const [width, height, source] of [
    [1080, 1920, 1080],
    [1920, 1080, 1920],
    [1920, 1080, 3200],
  ]) {
    if (source === 1920)
      await p.getByLabel("画面版式").selectOption("landscape");
    if (source === 3200) await p.locator(".layout-bar .v-switch").click();
    const canvas = p.locator(
      '.preview canvas[data-source-width="' + source + '"]',
    );
    await canvas.waitFor();
    await p.locator(".font-status").waitFor({ state: "hidden" });
    await p.waitForFunction(
      () =>
        document.querySelector(".preview iframe").contentDocument.fonts
          .status === "loaded",
    );
    await canvas.evaluate((el) => {
      window.captured = null;
      window.expected = el.toDataURL();
      const pixels = el
        .getContext("2d")
        .getImageData(0, 0, el.width, el.height).data;
      if (!pixels.some((v, i) => i % 4 === 0 && v > 150))
        throw Error("Empty frame");
    });
    await p.getByRole("button", { name: "导出", exact: true }).click();
    const d = p.waitForEvent("download", { timeout: 60000 });
    await p.getByRole("button", { name: /^MP4 / }).click();
    const file = await d;
    assert.equal(
      await p.evaluate(() => window.captured === window.expected),
      true,
    );
    const dimensions = execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      await file.path(),
    ])
      .toString()
      .trim();
    assert.equal(dimensions, width + "," + height);
    console.log(source, dimensions, "identical");
  }
} finally {
  await browser.close();
}
