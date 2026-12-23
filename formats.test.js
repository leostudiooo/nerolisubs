import test from "node:test";
import assert from "node:assert/strict";
import { parse, serialize, body } from "./src/formats.js";
import timeline from "./generator/timeline.cjs";
import { readFileSync } from "node:fs";
test("LRC repeats, translations, gap limit and audio end", () => {
  const { cues } = parse(
    "[00:01.00][00:10.00]Hello\n[00:01.00]你好\n[00:11.50]Bye",
    "lrc",
    "auto",
    5000,
    12000,
  );
  assert.deepEqual(
    cues.map((c) => c.end),
    [6000, 11500, 12000],
  );
  assert.equal(cues[0].lines[0].zh, "你好");
});
test("independent ends and overlap composition", () => {
  const { cues } = parse(
    "1\n00:00:01,010 --> 00:00:03,020\n甲\n\n2\n00:00:02,500 --> 00:00:04,000\n乙",
    "srt",
    "zh",
  );
  const data = JSON.parse(serialize(cues, "json", {}, 5000));
  assert.equal(data.slides[0].end, 3.02);
  assert.deepEqual(timeline(data.slides, 5).map(bodyOrGap), [
    "",
    "甲",
    "甲\n乙",
    "乙",
    "",
  ]);
  function bodyOrGap(c) {
    return c.type === "blank" ? "" : body(c);
  }
});
test("legacy manifests retain titles, pairs and blank gaps", () => {
  for (const f of ["manifest.example"]) {
    const text = readFileSync("./examples/" + f + ".json", "utf8");
    const { cues, meta } = parse(text, "json", "auto", 5000, 600000);
    const data = JSON.parse(serialize(cues, "json", meta, 600000));
    const project = (slides) =>
      timeline(slides, 600)
        .filter((c) => c.type !== "blank")
        .map((c) => [c.start, c.end, body(c)]);
    assert.deepEqual(project(data.slides), project(JSON.parse(text).slides));
  }
});
test("reject malformed slides and partially readable subtitle files", () => {
  for (const slides of [
    null,
    [{ start: null, type: "title" }],
    [{ type: "lyric", start: 0, lines: [null] }],
  ]) {
    assert.throws(() => parse(JSON.stringify({ slides }), "json", "auto"));
  }
  const good = "00:01.000 --> 00:02.000\nHello";
  assert.throws(() => parse(good + "\n\n2\nbroken", "srt", "auto"));
  assert.equal(
    parse("WEBVTT\n\nNOTE test\n\n" + good, "vtt", "auto").cues.length,
    1,
  );
});

import { editDraft } from "./src/domain/draft.js";
test("draft lines stay separate and explicit joins survive timing other lines", () => {
  const initial = { draft: "甲\n乙\n\n丙", mode: "auto", joins: [] };
  const time = { op: "timeDraft", start: 0, end: 500 };
  assert.equal(body(editDraft(initial, time).cue), "甲");
  const joined = editDraft(initial, {
    op: "joinDraft",
    first: 1,
    last: 2,
  }).editor;
  const { editor } = editDraft(joined, time);
  assert.deepEqual(editor.joins, [1]);
  assert.equal(body(editDraft(editor, time).cue), "乙\n丙");
  assert.equal(
    body(editDraft({ draft: "A\n甲\nB\n乙", mode: "en-zh" }, time).cue),
    "A\n甲",
  );
});
