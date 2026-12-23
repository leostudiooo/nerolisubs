import test from "node:test";
import assert from "node:assert/strict";
import {
  checkSourceAudioSize,
  checkAudioSize,
  checkAudioSpan,
} from "./src/domain/audioLimits.js";
test("reject oversized audio before reading", () => {
  checkSourceAudioSize(256 * 1024 ** 2);
  assert.throws(() => checkSourceAudioSize(256 * 1024 ** 2 + 1), /256 MiB/);
  checkAudioSize(128 * 1024 ** 2);
  assert.throws(() => checkAudioSize(128 * 1024 ** 2 + 1), /128 MiB/);
});
test("reject long compressed audio and excessive PCM even with a small file", () => {
  checkAudioSpan(900, 2, 44100);
  checkAudioSpan(1800, 2, 48000);
  checkAudioSpan(1800.04, 2, 44100, "mp3");
  assert.throws(() => checkAudioSpan(1800.2, 2, 48000, "aac"), /30 分钟/);
  assert.throws(() => checkAudioSpan(1800.01, 1, 8000), /30 分钟/);
  assert.throws(() => checkAudioSpan(900, 6, 8000), /672 MiB/);
  assert.throws(() => checkAudioSpan(1000, 2, 96000), /672 MiB/);
  assert.throws(() => checkAudioSpan(NaN, 2, 48000), /时长/);
  assert.throws(() => checkAudioSpan(900, 0, 48000), /声道/);
});
