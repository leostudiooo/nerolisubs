import { operations } from "../src/domain/commands.js";
import layouts from "../src/layouts.json" with { type: "json" };
export const print = (value) => console.log(JSON.stringify(value, null, 2));
const string = { type: "string" };
const percent = { type: "number", minimum: 0, maximum: 100 };
const variants = {
  sourceVariant: {
    enum: ["auto", "sc", "tc", "hc", "hk", "jp", "kr"],
    default: "auto",
  },
  fontVariant: { enum: ["sc", "tc", "hc", "hk"], default: "sc" },
};
const content = (...keys) => ({
  anyOf: keys.map((key) => ({
    required: [key],
    properties: { [key]: { type: "string", pattern: "\\S" } },
  })),
});
const line = {
  type: "object",
  properties: {
    en: { ...string, description: "原文，可用任意语言" },
    zh: { ...string, description: "译文或中文单语" },
    ...variants,
  },
  ...content("en", "zh"),
};
const time = { type: "number", minimum: 0, description: "秒，精确到毫秒" };
const slide = (type, properties = {}, extra = {}) => ({
  type: "object",
  required: ["type", "start", "end", ...(type === "lyric" ? ["lines"] : [])],
  properties: {
    id: string,
    type: { const: type },
    start: time,
    end: { ...time, exclusiveMinimum: 0 },
    ...variants,
    ...properties,
  },
  ...extra,
});
export const example = {
  title: "潮声",
  audio: "./song.wav",
  layout: "portrait",
  sourceVariant: "jp",
  fontVariant: "sc",
  slides: [
    {
      type: "title",
      start: 0,
      end: 3,
      titleZh: "潮声",
      titleEn: "潮騒",
      cast: "合唱团",
    },
    {
      type: "lyric",
      start: 3.25,
      end: 7,
      lines: [
        { en: "海の向こうに", zh: "在海的那一边" },
        { en: "朝が来る", zh: "晨光初现" },
      ],
    },
    { type: "blank", start: 7, end: 8 },
    { type: "lyric", start: 8, end: 11.5, lines: [{ zh: "潮声又起" }] },
  ],
};
const rules = [
  "start 和 end 为秒，左闭右开，end 必须大于 start。",
  "标题不能重叠。歌词可重叠，lines 内多组原文和译文同时显示。",
  "空档自然留白，背景持续显示。en 是原文，zh 是译文或中文单语。",
  "项目 audio 相对 JSON 目录解析。render 的 --audio 相对工作目录解析。",
  "横屏从顶部 8% 开始，超出上半屏会在编辑器提示。",
];
export const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "NeroliSubs",
  description: rules.join(" "),
  type: "object",
  required: ["slides"],
  properties: {
    title: string,
    nerolisubs: { const: 1 },
    audioBase64: {
      type: "string",
      contentEncoding: "base64",
      description: "嵌入音频优先于路径",
    },
    audioType: string,
    editor: {
      type: "object",
      properties: {
        draft: string,
        joins: { type: "array", items: { type: "integer", minimum: 1 } },
        mode: { enum: ["auto", "zh", "en", "en-zh", "zh-en"] },
        limit: { type: "number", minimum: 0.1, maximum: 60 },
      },
    },
    quality: { type: ["object", "null"] },
    audio: string,
    output: string,
    ...variants,
    layout: { enum: Object.keys(layouts), default: "portrait" },
    background: {
      type: "object",
      description: "横屏静态背景",
      required: ["data"],
      properties: {
        data: {
          type: "string",
          pattern: "^data:image/(jpeg|png|webp);base64,.+",
        },
        mask: { type: "boolean", default: true, description: "渐暗和渐进模糊" },
        x: { ...percent, default: 50 },
        y: { ...percent, default: 50 },
        brightness: { ...percent, default: 100 },
      },
    },
    slides: {
      type: "array",
      minItems: 0,
      items: {
        oneOf: [
          slide(
            "title",
            { titleEn: string, titleZh: string, show: string, cast: string },
            content("titleEn", "titleZh", "show", "cast"),
          ),
          slide("lyric", {
            lines: { type: "array", minItems: 1, items: line },
          }),
          slide("blank"),
        ],
      },
    },
  },
  examples: [example],
};
const commands = {
  mcp: ["mcp <session-directory>", "通过 stdio 连接桌面版，目录从帮助 → 连接 MCP / CLI 获取"],
  live: ["live <session-directory> <tool> [JSON]", "省略工具名列出参数，先用 project 读取当前版本"],
  init: [
    "init OUT.nsubs [--audio FILE] [--draft FILE.txt] [--background PHOTO]",
    "新建工程，媒体自动内嵌",
  ],
  pack: [
    "pack INPUT OUT.nsubs [--audio FILE] [--background PHOTO] [--mask on|off]",
    "从字幕或工程打包，缺少音频时请指定 --audio",
  ],
  inspect: ["inspect INPUT.nsubs", "输出可编辑的工程内容，省略媒体字节"],
  edit: [
    "edit INPUT.nsubs OUT.nsubs [--patch changes.json] [--ops ops.json] [--shift SECONDS] [--group 1-3] [--split 1]",
    "--ops 接受操作数组（毫秒、从 0 编号），见 help --json 的 operations。patch 顶层字段覆盖，slides 整组替换，editor 和 background 合并。编号从 1 开始。解组恢复原时间。支持 --audio、--draft、--background、--mask、--layout、--source、--target。",
  ],
  extract: [
    "extract INPUT.nsubs FILE [--asset audio|background]",
    "按原始字节提取媒体",
  ],
  qc: ["qc INPUT.nsubs|AUDIO [--audio FILE]", "桌面版 FFmpeg 质检，输出 JSON"],
  fix: [
    "fix INPUT.nsubs OUT.nsubs [--accept-risk]",
    "桌面版修复副本，红项需明确确认",
  ],
  preview: [
    "preview INPUT.nsubs OUT.png [--at SECONDS]",
    "桌面版输出指定时间画面和安全区提示",
  ],
  help: [
    "help [COMMAND] [--json]",
    "查看命令，--json 包含 Schema 和完整项目示例",
  ],
  schema: ["schema", "输出项目 JSON Schema，供编辑器和生成工具使用"],
  example: ["example", "输出可编辑的双语项目 JSON"],
  check: [
    "check INPUT [--duration SECONDS]",
    "检查字幕时间和内容，输出 JSON 的 count、overlaps、end（秒）。不执行音频质检。",
  ],
  convert: [
    "convert INPUT OUTPUT [--audio FILE] [--output FILE]",
    "转换字幕。--audio 和 --output 写入 JSON 元数据。",
  ],
  render: [
    "render INPUT OUTPUT.mp4 [--audio FILE]",
    "通过桌面主程序的隐藏 WebView 输出 MP4，需 H.264 和 AAC 编码支持。",
  ],
};
const options = {
  "--mode": "auto（默认）|en|zh|en-zh|zh-en，双语按行交替",
  "--source": variants.sourceVariant.enum.join("|") + "，原文默认 auto",
  "--target": variants.fontVariant.enum.join("|") + "，译文默认 sc",
  "--layout":
    "portrait（默认竖屏）|landscape（横屏）|led（按 3200∶1520 排版，仅横向压缩至 1920×1080）",
  "--duration": "音频秒数，用于检查越界",
  "--limit": "LRC 单句最长秒数，0.1 至 60，默认 5",
  "--json": "帮助与错误使用 JSON",
};
const quickstart = [
  "nerolisubs pack lyrics.srt show.nsubs --audio song.wav --background stage.jpg --layout led --mask off",
  "nerolisubs inspect show.nsubs",
  "nerolisubs edit show.nsubs ready.nsubs --shift 0.25",
  "nerolisubs render ready.nsubs show.mp4",
  "nerolisubs example > song.json",
  "nerolisubs check song.json --duration 12",
  "nerolisubs convert song.json song.srt",
  "nerolisubs render song.json song.mp4 --audio song.wav",
];
const formats = {
  input: ["nsubs","json", "srt", "vtt", "lrc", "ass", "ssa"],
  convert: ["nsubs","json", "srt", "vtt", "lrc"],
};
export function help(topic, json) {
  if (topic && !Object.hasOwn(commands, topic))
    throw Error("未知命令 " + topic + "，请运行 nerolisubs --help");
  const selected = topic ? { [topic]: commands[topic] } : commands;
  const io = "输出文件须为新文件。成功返回 0，失败返回非零并写入 stderr。";
  if (json)
    return print({
      commands: selected,
      options,
      formats,
      operations,
      quickstart,
      rules,
      io,
      layouts,
      schema,
      example,
    });
  console.log(
    [
      "NeroliSubs",
      ...Object.values(selected).map(
        ([usage, desc]) => "  nerolisubs " + usage + "  " + desc,
      ),
      "",
      "快速开始（渲染前准备至少 11.5 秒的 song.wav）",
      ...quickstart.map((c) => "  " + c),
      "",
      "输入 " +
        formats.input.join(" / ") +
        "   转换输出 " +
        formats.convert.join(" / "),
      ...Object.entries(options).map(
        ([key, value]) => "  " + key + "  " + value,
      ),
      ...rules,
      io,
    ].join("\n"),
  );
}
