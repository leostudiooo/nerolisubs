#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { extname, basename } from "node:path";
import { parse, serialize, body } from "../src/formats.js";
function main() {
  const options = Object.fromEntries(
    ["source", "target", "mode", "limit", "duration", "audio", "output"].map(
      (key) => [key, { type: "string" }],
    ),
  );
  const {
    values: v,
    positionals: [command, file, out, ...rest],
  } = parseArgs({
    options: { ...options, help: { type: "boolean" } },
    allowPositionals: true,
  });
  if (v.help || !command)
    return console.log(`nerolisubs check INPUT [--duration SECONDS]
nerolisubs convert INPUT OUTPUT [--source auto|sc|tc|hc|jp|kr] [--target sc|tc|hc]
  [--mode auto|en|zh|en-zh|zh-en] [--limit 5] [--duration SECONDS]
  [--audio song.wav] [--output video.mp4]
Input: json srt vtt lrc ass ssa   Output: json srt vtt lrc`);
  const ext = (f) =>
    extname(f || "")
      .slice(1)
      .toLowerCase();
  if (
    rest.length ||
    !["check", "convert"].includes(command) ||
    !["json", "srt", "vtt", "lrc", "ass", "ssa"].includes(ext(file)) ||
    (command === "convert"
      ? !["json", "srt", "vtt", "lrc"].includes(ext(out))
      : out)
  )
    throw Error("用法见 --help");
  const duration = Math.round(Number(v.duration ?? 0) * 1000),
    limit = Math.round(Number(v.limit ?? 5) * 1000);
  if (
    !Number.isSafeInteger(duration) ||
    duration < 0 ||
    !(limit >= 100 && limit <= 60000)
  )
    throw Error("请检查时长参数");
  const mode = v.mode ?? "auto";
  if (!["auto", "zh", "en", "zh-en", "en-zh"].includes(mode))
    throw Error("无效的文稿语言");
  const { meta, cues } = parse(
    readFileSync(file, "utf8"),
    ext(file),
    mode,
    limit,
    duration,
  );
  const sourceVariant = v.source ?? meta.sourceVariant ?? "auto",
    fontVariant = v.target ?? meta.fontVariant ?? "sc";
  if (
    !["auto", "jp", "kr", "sc", "tc", "hc", "hk"].includes(sourceVariant) ||
    !["sc", "tc", "hc", "hk"].includes(fontVariant)
  )
    throw Error("无效的字形选项");
  let overlaps = 0,
    maxEnd = 0,
    titleEnd = 0;
  for (const [i, c] of cues.entries()) {
    if (
      (c.type !== "blank" && !body(c).trim()) ||
      (duration && c.end > duration) ||
      c.start < titleEnd ||
      (c.type === "title" && c.start < maxEnd)
    )
      throw Error("第 " + (i + 1) + " 条为空、越界或标题重叠");
    if (c.start < maxEnd) overlaps++;
    if (c.type === "title") titleEnd = c.end;
    maxEnd = Math.max(maxEnd, c.end);
  }
  if (command === "check")
    return console.log(
      JSON.stringify({ count: cues.length, overlaps, end: maxEnd / 1000 }),
    );
  const title = meta.title || basename(file, extname(file));
  writeFileSync(
    out,
    serialize(
      cues,
      ext(out),
      {
        ...meta,
        title,
        sourceVariant,
        fontVariant,
        audio: v.audio ?? meta.audio ?? "./" + title + ".wav",
        output: v.output ?? meta.output ?? "./output/" + title + ".mp4",
      },
      duration,
    ),
    { flag: "wx" },
  );
}
try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
