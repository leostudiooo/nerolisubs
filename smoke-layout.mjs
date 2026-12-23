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
        if (this.canvas.matches(".preview canvas")) {
          this.canvas.dataset.sourceWidth = args[0].width;
          this.canvas.dataset.sourceHeight = args[0].height;
        } else if (
          !this.canvas.isConnected &&
          this.getContextAttributes().alpha === false &&
          !window.captured
        )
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
  // FFmpeg cannot seek back to finalize RIFF sizes when writing to stdout.
  const dataOffset = wav.indexOf("data") + 4;
  assert.ok(dataOffset > 4);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - dataOffset - 4, dataOffset);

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
  await p.locator('.qc[data-state="report"]').waitFor();
  const ledWidth = Math.round((1080 * 3200) / 1520);
  let landscapeRows;
  for (const [width, height, source] of [
    [1080, 1920, 1080],
    [1920, 1080, 1920],
    [1920, 1080, ledWidth],
  ]) {
    if (source === 1920)
      await p.getByLabel("画面版式").selectOption("landscape");
    if (source === ledWidth) await p.locator(".layout-bar .v-switch").click();
    const canvas = p.locator(
      '.preview canvas[data-source-width="' + source + '"]',
    );
    await canvas.waitFor();
    assert.equal(
      Number(await canvas.getAttribute("data-source-height")),
      height,
    );
    if (source === 1920) {
      const pixel = () =>
        canvas.evaluate(
          (el) => el.getContext("2d").getImageData(10, 10, 1, 1).data[0],
        );
      assert.equal(await pixel(), 0);
      await p.getByRole("button", { name: "背景", exact: true }).click();
      const photo = execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=white:s=640x360",
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "-",
      ]);
      await p.locator(".sheet input[type=file]").setInputFiles({
        name: "white.png",
        mimeType: "image/png",
        buffer: photo,
      });
      const toggle = p.getByText("背景蒙版", { exact: true });
      await toggle.waitFor();
      await p.waitForFunction(
        () =>
          document
            .querySelector(".preview canvas")
            .getContext("2d")
            .getImageData(10, 10, 1, 1).data[0] > 0,
      );
      assert.ok((await pixel()) < 120);
      await toggle.click();
      await p.waitForFunction(
        () =>
          document
            .querySelector(".preview canvas")
            .getContext("2d")
            .getImageData(10, 10, 1, 1).data[0] > 250,
      );
      await toggle.click();
      await p.keyboard.press("Escape");
      await p.locator(".sheet").waitFor({ state: "hidden" });
      assert.ok((await pixel()) < 120);
    }
    await p.locator(".font-status").waitFor({ state: "hidden" });
    await p.waitForFunction(
      () =>
        document.querySelector(".preview iframe").contentDocument.fonts
          .status === "loaded",
    );
    if (source !== 1080) {
      const rows = await canvas.evaluate((el) => {
        const { data } = el
          .getContext("2d")
          .getImageData(0, 0, el.width, el.height);
        const occupied = [];
        for (let y = 0; y < el.height; y++) {
          for (let x = 0; x < el.width; x++) {
            if (data[4 * (y * el.width + x)] > 150) {
              occupied.push(y);
              break;
            }
          }
        }
        return occupied;
      });
      if (source === 1920) landscapeRows = rows;
      else {
        assert.ok(rows.length);
        assert.equal(rows[0], landscapeRows[0]);
        assert.equal(rows.at(-1), landscapeRows.at(-1));
      }
      console.log(
        "Han capacity",
        await p
          .frameLocator(".preview iframe")
          .locator(".lyric-zh")
          .first()
          .evaluate((el) => {
            const test = el.cloneNode();
            el.parentNode.append(test);
            let count = 0;
            for (let i = 1; i <= 60; i++) {
              test.textContent = "歌".repeat(i);
              if (test.offsetHeight > 100) break;
              count = i;
            }
            test.remove();
            return count;
          }),
      );
    }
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
    const stream = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_streams",
        "-of",
        "json",
        await file.path(),
      ]),
    ).streams[0];
    assert.equal(stream.profile, "LC");
    assert.equal(stream.channels, 2);
    assert.equal(stream.sample_rate, "48000");
    console.log(stream.bit_rate);
    console.log(source, dimensions, "identical");
  }
} finally {
  await browser.close();
}
