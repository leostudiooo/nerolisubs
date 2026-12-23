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
      minItems: 1,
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
    "portrait（默认竖屏）|landscape（横屏）|led（3200×1520 压入 1920×1080）",
  "--duration": "音频秒数，用于检查越界",
  "--limit": "LRC 单句最长秒数，0.1 至 60，默认 5",
  "--json": "帮助与错误使用 JSON",
};
const quickstart = [
  "nerolisubs example > song.json",
  "nerolisubs check song.json --duration 12",
  "nerolisubs convert song.json song.srt",
  "nerolisubs render song.json song.mp4 --audio song.wav",
];
const formats = {
  input: ["json", "srt", "vtt", "lrc", "ass", "ssa"],
  convert: ["json", "srt", "vtt", "lrc"],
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
      quickstart,
      rules,
      io,
      layouts,
      schema,
      example,
    });
  console.log(
    [
      "NeroliSubs · 演出字幕视频",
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
