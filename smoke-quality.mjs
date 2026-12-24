import { checkAudioDrop } from "./smoke-audio-drop.mjs";
import { unpackProject } from "./src/archive.js";
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const repair = process.env.NEROLI_ENCODE_ONLY !== "1";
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
    repair ? "sine=duration=3" : "sine=duration=3,volume=3dB",
    "-ac",
    "2",
    "-ar",
    repair ? "44100" : "48000",
    "-f",
    "wav",
    "-",
  ]);
  // FFmpeg cannot seek back to finalize RIFF sizes when writing to stdout.
  const dataOffset = wav.indexOf("data") + 4;
  assert.ok(dataOffset > 4);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - dataOffset - 4, dataOffset);

  await p
    .locator("input[type=file]")
    .setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
  await p.locator('.qc[data-state="report"]').hover();
  await p.locator(".qc-popup").waitFor();
  await p.mouse.move(5, 5);
  await p.locator(".qc-popup").waitFor({ state: "hidden" });
  await p.locator(".qc").click();
  await p.getByText("查看完整报告").click();
  await p.locator("summary").click();
  const report = await p.locator(".sheet").innerText();
  assert.match(report, /疑似硬切/);
  if (repair) assert.match(report, /44100 Hz/);
  assert.match(report, /声道相关\s+1.00/);
  assert.match(report, /需人工处理/);
  await p.keyboard.press("Escape");
  await p.locator(".v-dialog").waitFor({ state: "hidden" });
  assert.equal(
    await p.locator(".filename").innerText(),
    repair ? "tone.fixed.m4a" : "tone.m4a",
  );
  async function download(button) {
    await p.getByRole("button", { name: "导出", exact: true }).click();
    const pending = p.waitForEvent("download");
    await p.getByRole("button", { name: button }).click();
    return (await pending).path();
  }
  const { readFileSync, writeFileSync } = await import("node:fs");
  const archive = await download(/NeroliSubs 工程/);
  const project = unpackProject(readFileSync(archive));
  const m4a = archive + ".m4a";
  writeFileSync(m4a, Buffer.from(project.audioBase64, "base64"));
  assert.equal(project.quality.encodedAAC, true);
  const audio = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      m4a,
    ]),
  ).streams[0];
  assert.deepEqual(
    [audio.codec_name, audio.profile, audio.sample_rate, audio.channels],
    ["aac", "LC", "48000", 2],
  );
  console.log("Working AAC", audio.bit_rate);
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
  const { streams } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name,profile,sample_rate,channels,width,height",
      "-of",
      "json",
      mp4,
    ]),
  );
  assert.deepEqual(
    streams.find((s) => s.codec_name === "aac"),
    {
      codec_name: "aac",
      profile: "LC",
      sample_rate: "48000",
      channels: 2,
    },
  );
  const video = streams.find((s) => s.codec_name === "h264");
  assert.deepEqual([video.width, video.height], [1080, 1920]);
  assert.equal(packetHash(mp4), packetHash(m4a));
  console.log("AAC packets identical");
  if (repair) {
    assert.ok(project.quality.original.items.some((i) => i.level === 1));
    const input = p.locator("input[type=file]").first();
    await input.setInputFiles({
      name: "saved.nsubs",
      mimeType: "application/zip",
      buffer: readFileSync(archive),
    });
    await p.locator('main[aria-busy="false"]').waitFor();
    await input.setInputFiles({
      name: "test.srt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "1\n00:00:00,100 --> 00:00:00,500\n甲\n\n2\n00:00:00,800 --> 00:00:01,600\n乙",
      ),
    });
    const rows = p.locator(".items button.item");
    await rows.first().click();
    await rows.nth(1).click({ modifiers: ["Shift"] });
    await p.getByText("分组", { exact: true }).click();
    assert.equal(await rows.count(), 1);
    await p.getByText("解组", { exact: true }).click();
    assert.equal(await rows.count(), 2);
    await p.locator(".qc").click();
    await p.getByText("查看完整报告").click();
    await p.locator(".sheet summary").click();
    await p.getByText(/已自动处理/).waitFor();
    let picker = false;
    p.on("filechooser", () => {
      picker = true;
    });
    await p.getByText("更换音源", { exact: true }).click();
    await p.locator(".v-dialog").waitFor({ state: "hidden" });
    assert.equal(picker, false);
    assert.equal(await p.locator(".qc").count(), 0);
    assert.equal(await p.locator("em").innerText(), "/ 00:00:00.000");
    const cleared = unpackProject(
      readFileSync(await download(/NeroliSubs 工程/)),
    );
    assert.ok(!cleared.audioBase64 && !cleared.audio && !cleared.quality);
    assert.deepEqual(
      cleared.slides.map((s) => [s.start, s.end]),
      [
        [0.1, 0.5],
        [0.8, 1.6],
      ],
    );
    await p.locator(".v-application").evaluate((el, bytes) => {
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array(bytes)], "replacement.wav", {
          type: "audio/wav",
        }),
      );
      el.dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: dt,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, Array.from(wav));
    await p.locator('.qc[data-state="report"]').waitFor();
    await p.getByText("replacement.fixed.m4a", { exact: true }).waitFor();
    await p.locator(".v-dialog").waitFor({ state: "hidden" });
    assert.match(
      await p.locator(".qc").getAttribute("aria-label"),
      /仍需人工处理/,
    );
    console.log("Report restored and source replaced");
    await checkAudioDrop(b, p.url(), wav);
  }
} finally {
  await b.close();
}
