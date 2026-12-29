import test from "node:test";
import assert from "node:assert/strict";
import { fps, movieTimeline, toI420 } from "./src/movieFrames.js";

test("long AAC timeline keeps final cue and blank tail on a single 30 fps grid", () => {
  const last = { start: 1060534, end: 1071700 };
  const { count, runs } = movieTimeline(
    [{ start: 1031592, end: 1032944 }, last],
    1080.189021,
  );
  assert.equal(fps, 30);
  assert.equal(count, 32405);
  assert.deepEqual(runs.at(-2), { first: 31816, limit: 32151, items: [last] });
  assert.deepEqual(runs.at(-1), { first: 32151, limit: 32405, items: [] });
  assert.equal(
    runs.reduce((n, r) => n + r.limit - r.first, 0),
    count,
  );
});
test("adjacent cues share one rounded boundary, even across overlaps", () => {
  const a = { start: 0, end: 413 },
    b = { start: 413, end: 1000 },
    c = { start: 400, end: 450 };
  const { runs } = movieTimeline([a, b, c], 1);
  assert.deepEqual(runs, [
    { first: 0, limit: 12, items: [a] },
    { first: 12, limit: 14, items: [b, c] },
    { first: 14, limit: 30, items: [b] },
  ]);
  assert.throws(() => movieTimeline([], NaN));
});
test("full range black, white and BT.709 red use planar 4:2:0", () => {
  const pixel = (r, g, b) => [r, g, b, 255];
  const row = [
    ...pixel(0, 0, 0),
    ...pixel(255, 255, 255),
    ...pixel(255, 0, 0),
    ...pixel(255, 0, 0),
  ];
  assert.deepEqual(
    [...toI420([...row, ...row], 4, 2)],
    [0, 255, 54, 54, 0, 255, 54, 54, 128, 99, 128, 255],
  );
});
