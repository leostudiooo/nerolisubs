#!/usr/bin/env node
import { packProject, unpackProject } from "../src/archive.js";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { extname, basename, resolve, dirname } from "node:path";
import { parse, serialize, body } from "../src/formats.js";
import layouts from "../src/layouts.json" with { type: "json" };
import { help, schema, example, print } from "./help.mjs";
import { checkTimeline } from "../src/core.js";
import { projectCommand } from "./project.mjs";
import { agentCommand } from "./agent.mjs";
async function main() {
  const options = Object.fromEntries(
    [
      "source",
      "target",
      "mode",
      "limit",
      "layout",
      "duration",
      "audio",
      "output",
      "at",
      "asset",
      "patch",
      "ops",
      "shift",
      "group",
      "split",
      "background",
      "mask",
      "draft",
    ].map((key) => [key, { type: "string" }]),
  );
  const {
    values: v,
    positionals: [command, file, out, ...rest],
  } = parseArgs({
    options: {
      ...options,
      help: { type: "boolean" },
      json: { type: "boolean" },
      "accept-risk": { type: "boolean" },
    },
    allowPositionals: true,
  });
  if (v.help || !command || command === "help")
    return help(command === "help" ? file : command, v.json);
  if (command === "mcp" || command === "live")
    return agentCommand(command, file, out, rest);
  if (command === "schema" || command === "example") {
    if (file)
      throw Error("请用 > 重定向输出，例如 nerolisubs example > song.json");
    return print(command === "schema" ? schema : example);
  }
  if (!rest.length && projectCommand(command, file, out, v)) return;
  const ext = (f) =>
    extname(f || "")
      .slice(1)
      .toLowerCase();
  if (
    rest.length ||
    !["check", "convert", "render"].includes(command) ||
    !["nsubs", "json", "srt", "vtt", "lrc", "ass", "ssa"].includes(ext(file)) ||
    (command === "convert"
      ? !["nsubs", "json", "srt", "vtt", "lrc"].includes(ext(out))
      : command === "render"
        ? ext(out) !== "mp4"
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
    ext(file) === "nsubs"
      ? JSON.stringify(unpackProject(readFileSync(file)))
      : readFileSync(file, "utf8"),
    ext(file) === "nsubs" ? "json" : ext(file),
    mode,
    limit,
    duration,
  );
  const layout = v.layout ?? meta.layout ?? "portrait";
  if (!Object.hasOwn(layouts, layout))
    throw Error("版式可选 portrait、landscape 或 led");
  const sourceVariant = v.source ?? meta.sourceVariant ?? "auto",
    fontVariant = v.target ?? meta.fontVariant ?? "sc";
  if (
    !["auto", "jp", "kr", "sc", "tc", "hc", "hk"].includes(sourceVariant) ||
    !["sc", "tc", "hc", "hk"].includes(fontVariant)
  )
    throw Error("无效的字形选项");
  const archive = ext(out) === "nsubs";
  const report = checkTimeline(
    cues,
    duration,
    command === "convert" && ["json", "nsubs"].includes(ext(out)),
  );
  if (command === "check") return console.log(JSON.stringify(report));
  const title = meta.title || basename(file, extname(file));
  if (command === "render") {
    if (!process.env.NEROLI_RENDER_PLAN)
      throw Error("请通过 NeroliSubs 桌面版主程序运行 render");
    if (v.audio) {
      delete meta.audioBase64;
      delete meta.quality;
    }
    const audio = v.audio
      ? resolve(v.audio)
      : meta.audio
        ? resolve(dirname(file), meta.audio)
        : resolve(dirname(file), title + ".wav");
    return console.log(
      JSON.stringify({
        audio,
        out: resolve(out),
        cues,
        meta: { ...meta, sourceVariant, fontVariant, layout },
      }),
    );
  }
  if (v.audio) {
    delete meta.audioBase64;
    delete meta.quality;
  }
  const text = serialize(
    cues,
    archive ? "json" : ext(out),
    {
      ...meta,
      title,
      layout,
      sourceVariant,
      fontVariant,
      audio: v.audio ?? meta.audio ?? "./" + title + ".wav",
      output: v.output ?? meta.output ?? "./output/" + title + ".mp4",
    },
    duration,
  );
  writeFileSync(
    out,
    archive
      ? packProject(JSON.parse(text), v.audio ? readFileSync(v.audio) : null)
      : text,
    { flag: "wx" },
  );
}
main().catch((error) => {
  console.error(
    process.argv.includes("--json")
      ? JSON.stringify({ error: error.message, help: "nerolisubs help --json" })
      : error.message,
  );
  process.exitCode = 1;
});
