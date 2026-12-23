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

import { liveProject } from "../src/domain/live.js";
import { execute } from "../src/core.js";
test("concurrent GUI changes invalidate machine edits without committing a partial batch", () => {
  let state = {
    editor: { draft: "甲\n乙", mode: "zh" },
    meta: { background: { data: "large" } },
    cues: [],
  };
  let writes = 0;
  const live = liveProject({
    id: "a",
    read: () => state,
    commit: (s) => {
      state = s;
      writes++;
      live.changed();
    },
  });
  const first = live.snapshot();
  assert.equal(first.state.meta.background.data, undefined);
  state.editor.draft = "甲\n丙";
  live.changed();
  const operations = [
    { op: "joinDraft", first: 0, last: 1 },
    { op: "timeDraft", start: 100, end: 500 },
  ];
  assert.throws(() => live.apply({ ...first, operations }), {
    code: "STALE_PROJECT",
  });
  const v = live.version();
  assert.throws(
    () =>
      live.apply({
        ...v,
        operations: [...operations, { op: "remove", index: 2 }],
      }),
    { code: "INVALID_EDIT" },
  );
  assert.equal(writes, 0);
  assert.deepEqual(live.apply({ ...v, operations }), { id: "a", revision: 2 });
  assert.equal(writes, 1);
  assert.deepEqual(state.cues[0].lines, [{ zh: "甲" }, { zh: "丙" }]);
  assert.throws(() => live.apply({ ...v, operations }), {
    code: "STALE_PROJECT",
  });
});
test("draft timing supports undo and redo in an offline transaction", () => {
  const state = { editor: { draft: "天", mode: "zh" }, cues: [] };
  const result = execute(state, [
    { op: "timeDraft", start: 0, end: 500 },
    { op: "undo" },
    { op: "redo" },
  ]);
  assert.equal(result.cues.length, 1);
  assert.equal(result.editor.draft, "");
});
