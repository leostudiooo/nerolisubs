import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, zipSync } from "fflate";
import {
  cachedWaveform,
  packProject,
  readArchive,
  unpackProject,
} from "./src/archive.js";
test("binary project preserves media and draft without duplicating inline bytes", () => {
  const p = {
    nerolisubs: 1,
    slides: [],
    editor: { draft: "花\nはな" },
    audio: "./歌.m4a",
    audioBase64: "AAH/Ag==",
    background: { mask: false, data: "data:image/png;base64,AwQF" },
  };
  const archive = packProject(p);
  const files = unzipSync(archive);
  assert.deepEqual([...files["audio.m4a"]], [0, 1, 255, 2]);
  assert.deepEqual([...files["background.png"]], [3, 4, 5]);
  assert.doesNotMatch(
    new TextDecoder().decode(files["project.json"]),
    /base64/i,
  );
  const { project, audio } = readArchive(archive);
  assert.equal("audioBase64" in project, false);
  assert.deepEqual(audio, files["audio.m4a"]);
  assert.deepEqual(project.editor, p.editor);
  assert.deepEqual(unpackProject(archive), p);
  delete files["audio.m4a"];
  assert.throws(() => unpackProject(zipSync(files)), /缺少媒体/);
});

test("project preserves multiple mid-song titles and independent lyrics", async () => {
  const { parse, serialize, body } = await import("./src/formats.js");
  const cues = [
    { type: "lyric", start: 0, end: 800, lines: [{ zh: "开唱" }] },
    { type: "title", start: 800, end: 2200, titleZh: "第一首" },
    { type: "lyric", start: 2200, end: 3100, lines: [{ zh: "副歌" }] },
    { type: "title", start: 3100, end: 4800, titleZh: "第二首" },
  ];
  const json = serialize(cues, "json", {}, 4800);
  const restored = parse(json, "json", "auto", 5, 4800).cues;
  const summarize = (c) => [c.type, c.start, c.end, body(c)];
  assert.deepEqual(restored.map(summarize), cues.map(summarize));
});

test("cached stereo peaks are tied to the saved source and duration", () => {
  const project = {
    audio: "./a.m4a",
    quality: { encodedAAC: true },
    slides: [],
  };
  const audio = Uint8Array.of(2, 5, 7);
  const wave = {
    rate: 4000,
    left: new Float32Array(4000),
    right: new Float32Array(4000),
  };
  wave.left[0] = 1;
  wave.right[3999] = 0.5;
  const bytes = packProject(project, audio, wave);
  const { cache } = readArchive(bytes);
  const restored = cachedWaveform(cache, 1);
  assert.equal(restored.left[0], 1);
  assert.equal(restored.right[0], 0);
  assert.ok(Math.abs(restored.right[3999] - 0.5) < 0.002);
  assert.equal(cachedWaveform(cache, 2), undefined);
  for (const name of ["audio.m4a", "waveform.bin"]) {
    const files = unzipSync(bytes);
    files[name][0] ^= 1;
    assert.equal(readArchive(zipSync(files)).cache, undefined);
  }
  assert.equal(readArchive(packProject(project, audio)).cache, undefined);
});
