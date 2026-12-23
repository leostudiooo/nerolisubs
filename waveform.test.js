import { test } from "node:test";
import assert from "node:assert/strict";
import { waveform, drawWaveform } from "./src/waveform.js";
test("right-channel transients align after scrolling and zooming", () => {
  const l = new Float32Array(48001),
    r = new Float32Array(l.length);
  r[24000] = 0.75;
  l[24001] = -0.5;
  r[48000] = 1;
  const wave = waveform([l, r], 48000);
  for (const [zoom, density, offset] of [
    [1600, 2, 400],
    [75, 2, 10],
    [1600, 1, 750],
  ]) {
    const bars = [];
    drawWaveform(
      {
        canvas: { width: 3200, height: 200 },
        fillRect: (...args) => bars.push(args),
      },
      wave,
      offset,
      zoom,
      density,
    );
    assert.deepEqual(bars, [
      [(zoom / 2 - offset) * density, 50, 1, 125],
      [(zoom - offset) * density, 100, 1, 100],
    ]);
  }
});

test("mono displays identical peaks on both sides", () => {
  const wave = waveform([new Float32Array([-0.625, 0.25])], 48000);
  assert.equal(wave.left[0], 0.625);
  assert.deepEqual(wave.left, wave.right);
});

test("project peaks stay on the correct channel across 30 second chunks", async () => {
  const { projectWaveform } = await import("./src/waveform.js");
  const starts = [];
  const ff = {
    exec(args) {
      starts.push(args[args.indexOf("-ss") + 1]);
      return 0;
    },
    readFile() {
      const pcm = new Int16Array(starts.length === 1 ? 30 * 96000 : 96);
      if (starts.length === 1) pcm[pcm.length - 2] = -32768;
      else pcm[1] = 16384;
      return new Uint8Array(pcm.buffer);
    },
    deleteFile() {},
  };
  const { wave, duration } = await projectWaveform(
    ff,
    30.001,
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(starts, ["0", "30"]);
  assert.equal(duration, 30001);
  assert.equal(wave.left[119999], 1);
  assert.equal(wave.right[120000], 0.5);
  assert.equal(wave.left[120000], 0);
  ff.exec = () => 1;
  await assert.rejects(
    projectWaveform(ff, 1, new AbortController().signal, () => {}),
    /解码失败/,
  );
});
