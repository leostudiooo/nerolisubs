// All editing uses integer milliseconds. Manifest boundaries use seconds.
export const pad = (n) => String(n).padStart(2, "0");
export function stamp(t, separator = ".") {
  t = Math.round(t);
  return (
    [
      Math.floor(t / 3600000),
      Math.floor(t / 60000) % 60,
      Math.floor(t / 1000) % 60,
    ]
      .map(pad)
      .join(":") +
    separator +
    String(t % 1000).padStart(3, "0")
  );
}
export function ms(s) {
  return Math.round(
    s
      .replace(",", ".")
      .split(":")
      .reduce((a, b) => a * 60 + Number(b), 0) * 1000,
  );
}
export function sourceLanguage(text, variant, fallback = "sc") {
  const tags = {
    jp: "ja-JP",
    kr: "ko-KR",
    tc: "zh-TW",
    sc: "zh-CN",
    hk: "zh-HK",
    hc: "zh-HK",
  };
  return (
    tags[variant] ||
    (/[ぁ-ヿ]/u.test(text)
      ? tags.jp
      : /[가-힣ㄱ-ㆎᄀ-ᇿ]/u.test(text)
        ? tags.kr
        : tags[fallback] || tags.sc)
  );
}
export function pairs(text, mode) {
  const rows = text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  if (mode === "auto") {
    if (rows.length === 2 && isZh(rows[0]) !== isZh(rows[1]))
      mode = isZh(rows[0]) ? "zh-en" : "en-zh";
    else mode = isZh(text) ? "zh" : "en";
  }
  if (!mode.includes("-")) return [{ [mode]: rows.join("\n") }];
  const [first, second] = mode.split("-"),
    result = [];
  for (let i = 0; i < rows.length; i += 2)
    result.push({ [first]: rows[i], [second]: rows[i + 1] || "" });
  return result;
}
const isZh = (s) =>
  !/[ぁ-ヿ가-힣ㄱ-ㆎᄀ-ᇿ]/u.test(s) && /[\u3400-\u9fff]/.test(s);
export const body = (c) =>
  c.type === "title"
    ? [c.titleEn, c.titleZh, c.show, c.cast].filter(Boolean).join("\n")
    : c.lines
        .flatMap((l) => [l.en, l.zh])
        .filter(Boolean)
        .join("\n");
// Blank lines only delimit bilingual pairs. Grouping is explicit.
export function draftModel(text, mode) {
  const source = String(text || "").replace(/\r\n?/g, "\n");
  const blocks = [];
  let block = [],
    offset = 0;
  for (const raw of source.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (block.length) blocks.push(block);
      block = [];
    } else {
      const start = offset + raw.indexOf(trimmed);
      block.push({
        text: trimmed,
        start,
        end: start + trimmed.length,
        unit: 0,
      });
    }
    offset += raw.length + 1;
  }
  if (block.length) blocks.push(block);
  const units = [],
    lines = [];
  for (const blockLines of blocks) {
    const step = mode.includes("-") ? 2 : 1;
    for (let i = 0; i < blockLines.length; i += step) {
      const unit = units.length;
      const paired = blockLines.slice(i, i + step);
      paired.forEach((line) => {
        line.unit = unit;
        lines.push(line);
      });
      units.push(paired.map((line) => line.text).join("\n"));
    }
  }
  return { units, lines };
}
export function manuscript(text, mode) {
  return draftModel(text, mode).units;
}
export function parse(text, ext, mode, limit, total = 0) {
  if (typeof text === "string")
    text = text
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .trim();
  let meta = {},
    cues = [];
  function add(start, end, value, extra = {}) {
    cues.push({
      type: "lyric",
      lines: pairs(value, mode),
      ...extra,
      start,
      end,
    });
  }
  if (ext === "json") {
    const { slides, ...rest } =
      typeof text === "string" ? JSON.parse(text) : text;
    if (!Array.isArray(slides)) throw Error("工程缺少 slides 数组");
    for (const [i, slide] of slides.entries()) {
      if (
        !Number.isFinite(slide?.start) ||
        slide.start < 0 ||
        (slide.end != null && !Number.isFinite(slide.end))
      )
        throw Error("第 " + (i + 1) + " 页时间无效");
      if (
        slide.type === "lyric" &&
        (!Array.isArray(slide.lines) ||
          slide.lines.some(
            (line) =>
              !line ||
              typeof line !== "object" ||
              !["zh", "en"].some((k) => typeof line[k] === "string") ||
              ["zh", "en"].some(
                (k) => line[k] != null && typeof line[k] !== "string",
              ),
          ))
      )
        throw Error("第 " + (i + 1) + " 页歌词格式无效");
    }
    meta = rest;
    slides.sort((a, b) => a.start - b.start);
    slides.forEach(({ start, end, type, ...s }, i) => {
      if (type === "blank" && end == null) return;
      if (
        type !== "blank" &&
        type !== "title" &&
        (type !== "lyric" || !Array.isArray(s.lines))
      )
        throw Error("无法识别第 " + (i + 1) + " 页");
      const next = slides[i + 1];
      add(
        Math.round(start * 1000),
        end != null
          ? Math.round(end * 1000)
          : next
            ? Math.round(next.start * 1000)
            : total || Math.round(start * 1000) + 5000,
        "",
        {
          ...s,
          ...(type === "blank" ? { lines: [] } : {}),
          type,
          openEnd: end == null && !next,
        },
      );
    });
  } else if (ext === "lrc") {
    const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0);
    const map = new Map();
    for (const line of text.split("\n")) {
      const re = /\[(\d+:\d{1,2}(?:[.:]\d{1,3})?)\]/g;
      const value = line
        .replace(re, "")
        .replace(/<\d+:\d+(?:\.\d+)?>/g, "")
        .trim();
      for (const [, time] of line.matchAll(re)) {
        const t = Math.max(0, ms(time.replace(/^(\d+:\d+):/, "$1.")) + offset);
        map.set(t, [map.get(t), value].filter(Boolean).join("\n"));
      }
    }
    const times = [...map.keys()].sort((a, b) => a - b);
    times.forEach((t, i) => {
      if (map.get(t))
        add(
          t,
          Math.min(
            times[i + 1] ?? Infinity,
            t + limit,
            total > t ? total : Infinity,
          ),
          map.get(t),
          { lrcUntil: times[i + 1] ?? null },
        );
    });
  } else if (ext === "ass" || ext === "ssa") {
    for (const line of text.split("\n")) {
      if (!/^Dialogue:/i.test(line)) continue;
      const [, a, b, , , , , , , ...rest] = line.split(",");
      const value = rest
        .join(",")
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\[Nn]/g, "\n");
      if (value.trim()) add(ms(a), ms(b), value);
    }
  } else {
    for (const block of text.split(/\n[ \t]*\n+/)) {
      const match = block.match(
        /^([\d:.,]+)\s*-->\s*([\d:.,]+)[^\n]*\n([\s\S]+)/m,
      );
      if (
        ext === "vtt" &&
        /^(NOTE(?:[ \t]|$)|STYLE$|REGION$)/m.test(block.split("\n")[0])
      )
        continue;
      if (!match && !(ext === "vtt" && /^WEBVTT(?:\s|$)/.test(block)))
        throw Error("字幕段格式无效：" + block.slice(0, 40));
      if (match)
        add(ms(match[1]), ms(match[2]), match[3].replace(/<[^>]+>/g, ""));
    }
  }
  if (!cues.length && !(ext === "json" && meta.nerolisubs === 1))
    throw Error("没有读到字幕，请检查文件格式");
  if (
    cues.some(
      (c) => !(c.start >= 0 && c.end > c.start && Number.isFinite(c.end)),
    )
  )
    throw Error("字幕时间无效，请检查起止时间和音频长度");
  return { meta, cues: cues.sort((a, b) => a.start - b.start) };
}
export function serialize(cues, ext, meta, total) {
  if (!cues.length && ext !== "json") throw Error("请先添加字幕");
  if (ext === "json") {
    const slides = [];
    for (const [i, c] of cues.entries()) {
      const { start, end, openEnd, lrcUntil, lines, ...slide } = c;
      if (total && end > total) throw Error("第 " + (i + 1) + " 条超出音频");
      slide.id ||= "cue_" + (i + 1);
      if (slide.type === "lyric") slide.lines = lines;
      slides.push({ ...slide, start: start / 1000, end: end / 1000 });
    }
    return JSON.stringify({ ...meta, slides }, null, 2);
  }
  cues = cues.filter((c) => c.type !== "blank");
  if (!cues.length) throw Error("没有可导出的字幕");
  const lrc = (t) => "[" + pad(Math.floor(t / 60000)) + stamp(t).slice(5) + "]";
  if (ext === "lrc")
    return cues
      .map((c) =>
        body(c)
          .split("\n")
          .map((s) => lrc(c.start) + s)
          .join("\n"),
      )
      .join("\n");
  const vtt = ext === "vtt",
    time = (t) => stamp(t, vtt ? "." : ",");
  return (
    (vtt ? "WEBVTT\n\n" : "") +
    cues
      .map(
        (c, i) =>
          i + 1 + "\n" + time(c.start) + " --> " + time(c.end) + "\n" + body(c),
      )
      .join("\n\n")
  );
}
