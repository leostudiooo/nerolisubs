import { chromium } from "playwright-core";
import { createServer } from "vite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const dir = mkdtempSync(tmpdir() + "/neroli-video-");
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  page.on("pageerror", console.error);
  await page.route("**/movie-test", (route) =>
    route.fulfill({ contentType: "text/html", body: "<input type=file>" }),
  );
  await page.goto(server.resolvedUrls.local[0] + "movie-test");
  for (const [ext, target] of [
    ["m4a", "landscape"],
    ["wav", "portrait"],
  ]) {
    const file = dir + "/sample." + ext;
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=stereo",
      "-t",
      "2.128",
      file,
    ]);
    await page.setInputFiles("input", file);
    const download = page.waitForEvent("download");
    await page.evaluate(async (target) => {
      const { renderMovie } = await import("/src/movie.js");
      const blob = await renderMovie(
        document.querySelector("input").files[0],
        [{ start: 413, end: 762, type: "lyric", lines: [] }],
        { quality: { fixed: true } },
        () => {},
        target,
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "movie.mp4";
      a.click();
    }, target);
    const path = await (await download).path();
    const {
      streams: [v, a],
    } = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        path,
      ]),
    );
    console.log(
      target,
      v.profile,
      v.level,
      v.pix_fmt,
      v.avg_frame_rate,
      v.duration,
      a.duration,
    );
    assert.equal(v.profile, "High");
    assert.equal(v.level, 40);
    assert.equal(v.color_range, "pc");
    assert.equal(a.profile, "LC");
    assert.equal(v.pix_fmt, "yuvj420p");
    assert.equal(v.r_frame_rate, "30/1");
    assert.equal(v.avg_frame_rate, "30/1");
    const delta = Number(a.duration) - Number(v.duration);
    assert.ok(delta >= 0 && delta < 1 / 30);
  }
} finally {
  await browser?.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
