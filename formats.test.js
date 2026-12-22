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
  for (const f of [
    "manifest.example",
  ]) {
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
