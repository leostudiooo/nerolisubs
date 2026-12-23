import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits } from "../src/core.js";
test("grouping restores unequal spans and gaps; failed edits leave the original untouched", () => {
  const input = [
    { type: "lyric", start: 0, end: 400, lines: [{ zh: "山" }] },
    { type: "lyric", start: 600, end: 2300, lines: [{ zh: "海" }] },
  ];
  const original = structuredClone(input);
  const ops = [
    { op: "group", first: 0, last: 1 },
    { op: "split", first: 0 },
  ];
  assert.deepEqual(applyEdits(input, ops).cues, original);
  assert.throws(
    () =>
      applyEdits(input, [
        { op: "remove", index: 0 },
        { op: "retime", index: 1, start: 0, end: 2 },
      ]),
    /操作 2/,
  );
  assert.deepEqual(input, original);
});
