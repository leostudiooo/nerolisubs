import { execute, checkTimeline } from "../src/core.js";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { parse, serialize, body } from "../src/formats.js";
import layouts from "../src/layouts.json" with { type: "json" };
const ext = (f) =>
  extname(f || "")
    .slice(1)
    .toLowerCase();
import { packProject, unpackProject } from "../src/archive.js";
const read = (f) => readFileSync(f, "utf8");
const write = (f, data) => writeFileSync(f, data, { flag: "wx" });
function number(value, min = 0, max = Infinity) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max)
    throw Error("无效数值 " + value);
  return n;
}
export function projectCommand(cmd, file, out, v) {
  if (
    ![
      "init",
      "pack",
      "edit",
      "inspect",
      "extract",
      "qc",
      "fix",
      "preview",
    ].includes(cmd)
  )
    return false;
  const init = cmd === "init",
    job = ["preview", "qc", "fix"].includes(cmd);
  if (!file || (["init", "inspect", "qc"].includes(cmd) ? out : !out))
    throw Error("用法见 nerolisubs help " + cmd);
  if (init) out = file;
  if (
    out &&
    cmd !== "extract" &&
    (cmd === "preview"
      ? ext(out) !== "png"
      : !["json", "nsubs"].includes(ext(out)))
  )
    throw Error("输出扩展名错误");
  const audioOnly = cmd === "qc" && !["json", "nsubs"].includes(ext(file));
  const kind = ext(file);
  if (
    !init &&
    !audioOnly &&
    !["json", "nsubs"].includes(kind) &&
    cmd !== "pack"
  )
    throw Error("需要 .nsubs 或 JSON 工程");
  let p =
    init || audioOnly
      ? { slides: [] }
      : kind === "nsubs"
        ? unpackProject(readFileSync(file))
        : kind === "json"
          ? JSON.parse(read(file))
          : kind === "txt"
            ? { slides: [], editor: { draft: read(file) } }
            : null;
  if (!p) {
    const parsed = parse(
      read(file),
      kind,
      v.mode || "auto",
      1000 * number(v.limit ?? 5, 0.1, 60),
      1000 * number(v.duration ?? 0),
    );
    p = JSON.parse(serialize(parsed.cues, "json", parsed.meta, 0));
  }
  if (cmd === "inspect") {
    const { audioBase64, background, ...rest } = p;
    const { data, ...settings } = background || {};
    console.log(
      JSON.stringify(
        { ...rest, ...(background && { background: settings }) },
        null,
        2,
      ),
    );
    return true;
  }
  if (cmd === "extract") {
    const data =
      (v.asset ?? "audio") === "audio"
        ? p.audioBase64
        : v.asset === "background"
          ? p.background?.data?.split(",")[1]
          : null;
    if (!data) throw Error("没有对应的嵌入素材");
    write(out, Buffer.from(data, "base64"));
    return true;
  }
  if (v.patch) {
    const patch = JSON.parse(read(v.patch));
    for (const key of ["editor", "background"])
      if (patch[key]) patch[key] = { ...p[key], ...patch[key] };
    p = { ...p, ...patch };
  }
  p.nerolisubs = 1;
  p.title ??= basename(file, extname(file));
  p.layout = v.layout ?? p.layout ?? "portrait";
  if (!Object.hasOwn(layouts, p.layout)) throw Error("无效版式");
  p.sourceVariant = v.source ?? p.sourceVariant ?? "auto";
  p.fontVariant = v.target ?? p.fontVariant ?? "sc";
  if (
    !["auto", "jp", "kr", "sc", "tc", "hc", "hk"].includes(p.sourceVariant) ||
    !["sc", "tc", "hc", "hk"].includes(p.fontVariant)
  )
    throw Error("无效字形");
  p.editor ??= {};
  if (v.mode) p.editor.mode = v.mode;
  if (!["auto", "zh", "en", "en-zh", "zh-en"].includes(p.editor.mode ?? "auto"))
    throw Error("无效文稿模式");
  if (v.limit) p.editor.limit = number(v.limit, 0.1, 60);
  if (v.draft) Object.assign(p.editor, { draft: read(v.draft), joins: [] });
  const audio = v.audio || (audioOnly ? file : null);
  if (audio) {
    p.audio = "./" + basename(audio);
    p.audioBase64 = readFileSync(audio, "base64");
    p.audioType =
      "audio/" + ({ mp3: "mpeg", m4a: "mp4" }[ext(audio)] || ext(audio));
    delete p.quality;
  }
  if ((cmd === "pack" || cmd === "fix" || cmd === "qc") && !p.audioBase64)
    throw Error("请用 --audio 指定音频");
  if (v.background) {
    const mime = { png: "png", jpg: "jpeg", jpeg: "jpeg", webp: "webp" }[
      ext(v.background)
    ];
    if (!mime) throw Error("背景支持 PNG、JPEG 或 WebP");
    p.background = {
      ...p.background,
      data:
        "data:image/" +
        mime +
        ";base64," +
        readFileSync(v.background, "base64"),
    };
  }
  if (v.mask) {
    if (!p.background?.data || !["on", "off"].includes(v.mask))
      throw Error("需要背景图片和 --mask on|off");
    p.background.mask = v.mask === "on";
  }
  if (p.background && !p.background.data) throw Error("缺少背景数据");
  const { audioBase64, ...small } = p;
  let { cues } = parse(
    JSON.stringify(small),
    "json",
    p.editor.mode || "auto",
    5000,
    0,
  );
  const ops = [];
  if (v.shift)
    ops.push({
      op: "shift",
      ms: Math.round(number(v.shift, -Infinity) * 1000),
    });
  if (v.group) {
    const [a, b] = v.group.split("-").map(Number);
    ops.push({ op: "group", first: a - 1, last: b - 1 });
  }
  if (v.split) ops.push({ op: "split", first: Number(v.split) - 1 });
  if (v.ops) {
    const batch = JSON.parse(read(v.ops));
    if (!Array.isArray(batch) || !batch.length)
      throw Error("请提供非空操作数组");
    ops.push(...batch);
  }
  if (ops.length) {
    const result = execute({ cues, editor: p.editor }, ops, {
      allowEmpty: true,
      duration: Math.round(number(v.duration ?? 0) * 1000),
    });
    cues = result.cues;
    p.editor = result.editor;
  } else
    checkTimeline(
      cues,
      Math.round(number(v.duration ?? 0) * 1000),
      cmd === "init" || cmd === "edit" || job || !!p.editor?.draft,
    );
  p.slides = JSON.parse(serialize(cues, "json", {}, 0)).slides;
  if (job) {
    if (!process.env.NEROLI_RENDER_PLAN) throw Error("请用桌面版主程序");
    console.log(
      JSON.stringify({
        action: cmd,
        out: out || "",
        meta: p,
        cues,
        at: number(v.at ?? 0) * 1000,
        acceptRisk: !!v["accept-risk"],
      }),
    );
  } else
    write(
      out,
      ext(out) === "nsubs" ? packProject(p) : JSON.stringify(p, null, 2),
    );
  return true;
}
