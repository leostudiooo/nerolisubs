import test from "node:test";
import assert from "node:assert/strict";
import { punchBoundaries } from "./src/domain/timeline.js";
import { removeDraftGroups } from "./src/domain/draft.js";
test("J/K trims crossed edges but preserves covered lyrics and reserved pages", () => {
  const cues = [
    [0, 1500],
    [1500, 1600],
    [1600, 2400],
    [2400, 3000],
  ].map(([start, end]) => ({ type: "lyric", start, end, lrcUntil: end }));
  const result = punchBoundaries(cues, 1000, 2000);
  assert.deepEqual(
    result.map((c) => [c.start, c.end]),
    [
      [0, 1000],
      [1500, 1600],
      [2000, 2400],
      [2400, 3000],
    ],
  );
  assert.equal(result[1], cues[1]);
  assert.equal(cues[0].end, 1500);
  assert.equal("lrcUntil" in result[2], false);
  for (const type of ["blank", "title"]) {
    const page = { type, start: 0, end: 1100 };
    assert.equal(punchBoundaries([page], 1000, 1500)[0], page);
  }
});
test("deleting separated draft rows preserves remaining group", () => {
  const result = removeDraftGroups(
    { draft: "一\n二\n三\n四", mode: "auto", joins: [2] },
    new Set([0, 2]),
  );
  assert.equal(result.draft, "二\n三");
  assert.deepEqual(result.joins, [1]);
});

import { moveBounds, moveSelection } from "./src/domain/timeline.js";
test("disjoint clips move together up to the nearest fixed boundary", () => {
  const cues = [
    [100, 200],
    [400, 500],
    [900, 1000],
    [1100, 1300],
  ].map(([start, end]) => ({ start, end }));
  const ids = new Set([0, 2]);
  assert.deepEqual(moveBounds(cues, ids, 1500), { min: -100, max: 100 });
  const result = moveSelection(cues, ids, 100, 1500);
  assert.deepEqual(
    result.map((c) => [c.start, c.end]),
    [
      [200, 300],
      [400, 500],
      [1000, 1100],
      [1100, 1300],
    ],
  );
  assert.equal(result[1], cues[1]);
  assert.equal(moveSelection(cues, ids, 101, 1500), cues);
  assert.deepEqual(moveBounds(cues, new Set([2, 3]), 1500), {
    min: -400,
    max: 200,
  });
});
test("internal overlaps survive and external overlaps cannot increase", () => {
  const cues = [
    [100, 400],
    [300, 600],
    [500, 800],
  ].map(([start, end]) => ({ start, end }));
  const ids = new Set([1, 2]);
  assert.deepEqual(moveBounds(cues, ids, 1000), { min: 0, max: 200 });
  const result = moveSelection(cues, ids, 100, 1000);
  assert.equal(result[1].start, 400);
  assert.equal(result[1].end - result[2].start, 100);
});
