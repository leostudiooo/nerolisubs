import { sourceLanguage } from "./formats.js";
import { createFontDownload } from "./font-download.js";
import { reactive } from "vue";
export const progress = reactive({ total: 0, done: 0, failed: false });
const sources = [
  "https://cdn.jsdmirror.com/npm/",
  "https://cdn.jsdelivr.net/npm/",
];
const tasks = new Map();
const native = window.__TAURI_INTERNALS__;
async function cache(key, data) {
  if (native)
    return native.invoke("font_cache", {
      key,
      bytes: data ? [...new Uint8Array(data)] : null,
    });
  const store = await caches.open("neroli-fonts-v1");
  const url = sources[0] + key;
  if (data) return store.put(url, new Response(data));
  return (await store.match(url))?.arrayBuffer();
}
async function valid(data, key) {
  if (!data?.byteLength) return false;
  const digest = await crypto.subtle.digest("SHA-256", data);
  return (
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("") === key
  );
}
const transfers = new Map();
function download(path, key) {
  if (!transfers.has(key))
    transfers.set(
      key,
      fetchFont(path, key).finally(() => transfers.delete(key)),
    );
  return transfers.get(key);
}
async function fetchFont(path, key) {
  const saved = await cache(key).catch(() => null);
  if (await valid(saved, key)) return { data: saved, stored: true };
  for (const base of sources) {
    try {
      const r = await fetch(base + path, {
        signal: AbortSignal.timeout(8500),
        referrerPolicy: "no-referrer",
      });
      if (!r.ok) continue;
      const data = await r.arrayBuffer();
      if (!(await valid(data, key))) continue;
      const stored = await cache(key, data).then(
        () => true,
        () => false,
      );
      return { data, stored };
    } catch {}
  }
  throw Error("字体加载失败，请检查网络后重试");
}
// Bound simultaneous cache reads, network requests and font decodes.
const waiting = [];
let active = 0;
async function scheduled(work) {
  if (active >= 8) await new Promise((resolve) => waiting.push(resolve));
  else active++;
  try {
    return await work();
  } finally {
    if (waiting.length) waiting.shift()();
    else active--;
  }
}
export function part([path, key, ranges], family, weight) {
  // One binary can be used by more than one @font-face declaration. Cache the
  // loaded binary by its hash, but cache the generated rule by its full face
  // description. Reusing a rule for a different range can make WebKit fall
  // back for a single character even though its subset is already cached.
  const taskKey = [key, family, weight, ranges].join("\0");
  if (!tasks.has(taskKey)) {
    if (progress.total === progress.done)
      Object.assign(progress, { total: 0, done: 0, failed: false });
    progress.total++;
    const job = scheduled(async () => {
      const { data } = await download(path, key);
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob([data], { type: "font/woff2" }));
      });

      const range = ranges
        .split(",")
        .map((x) => "U+" + x)
        .join(",");
      await new FontFace(family, data).load();
      return (
        '@font-face{font-family:"' +
        family +
        '";src:url(' +
        url +
        ") format('woff2');font-style:normal;font-display:block;font-weight:" +
        weight +
        ";unicode-range:" +
        range +
        "}"
      );
    })
      .catch((e) => {
        progress.failed = true;
        tasks.delete(taskKey);
        throw e;
      })
      .finally(() => progress.done++);
    tasks.set(taskKey, job);
  }
  return tasks.get(taskKey);
}
// Private family names keep WebKit from substituting local fonts.
const regions = {
  "zh-CN": ["sc", "Neroli Source Han Serif SC"],
  "zh-TW": ["tc", "Neroli Noto Serif TC"],
  "zh-HK": ["hk", "Neroli Noto Serif HK"],
  "ja-JP": ["jp", "Neroli Noto Serif JP"],
  "ko-KR": ["kr", "Neroli Noto Serif KR"],
  latin: ["latin", "Neroli Source Serif 4"],
};
export const stageFonts = Object.entries(regions)
  .filter(([lang]) => lang !== "latin")
  .map(
    ([lang, [, family]]) =>
      `.stage [lang="${lang}"] {font-family:"${regions.latin[1]}","${family}",serif}`,
  )
  .join("\n");
const indices = import.meta.glob("./font-*.json");
export const offlineFonts = createFontDownload(
  () =>
    Promise.all(
      Object.values(indices).map(async (load) => (await load()).default),
    ),
  async (key, path) => {
    const { stored } = await download(path, key);
    if (!stored) throw Error("字体缓存写入失败");
  },
);
const lookups = new Map();
export async function lookup(region, weight) {
  const key = region + weight;
  if (!lookups.has(key)) {
    const common = region === "latin" || region === "sc";
    const file = common ? "index" : region;
    const { default: rows } = await indices["./font-" + file + ".json"]();
    const map = new Map();
    for (const row of rows) {
      if (
        common
          ? row[0].startsWith("@") !== (region === "latin")
          : region !== "ui" && !row[0].includes("-" + weight + "-normal")
      )
        continue;
      for (const range of row[2].split(",")) {
        const [a, b = a] = range.split("-").map((n) => parseInt(n, 16));
        for (let i = a; i <= b; i++) if (!map.has(i)) map.set(i, row);
      }
    }
    lookups.set(key, map);
  }
  return lookups.get(key);
}

async function load(lang, weight, text) {
  const [region, family] = regions[lang] || regions["zh-CN"];
  const variable = region === "latin" || region === "sc";
  const map = await lookup(region, variable ? 0 : weight);
  const parts = new Set(
    Array.from(text, (c) => map.get(c.codePointAt(0))).filter(Boolean),
  );
  return Promise.all(
    [...parts].map((row) => part(row, family, variable ? "200 900" : weight)),
  );
}

// Index text independently of the current playhead and the visible list tab.
export function projectCharacters(items, meta, draft = []) {
  const runs = new Map();
  function include(text, lang, weight) {
    for (const ch of text || "") {
      if (/^[\r\n\t]$/.test(ch)) continue;
      const latin = ch.codePointAt(0) < 0x3000 && !/[ᄀ-ᇿ]/u.test(ch);
      const id = latin ? "latin:400" : lang + ":" + weight;
      if (!runs.has(id)) runs.set(id, new Set());
      runs.get(id).add(ch);
    }
  }
  function lyrics(lines, cue) {
    for (const line of lines || []) {
      const variant = line.fontVariant || cue.fontVariant || meta.fontVariant;
      if (line.en)
        include(
          line.en,
          sourceLanguage(
            line.en,
            line.sourceVariant || cue.sourceVariant || meta.sourceVariant,
            variant,
          ),
          400,
        );
      include(line.zh, sourceLanguage("", variant), 500);
    }
  }
  for (const cue of items) {
    if (cue.type !== "title") {
      lyrics(cue.lines, cue);
      continue;
    }
    const variant = cue.fontVariant || meta.fontVariant;
    if (cue.titleEn)
      include(
        cue.titleEn,
        sourceLanguage(
          cue.titleEn,
          cue.sourceVariant || meta.sourceVariant,
          variant,
        ),
        400,
      );
    for (const field of ["titleZh", "show", "cast"])
      include(cue[field], sourceLanguage("", variant), 500);
  }
  lyrics(draft, meta);
  return runs;
}

export async function projectFonts(runs) {
  const rules = await Promise.all(
    [...runs].map(([key, chars]) => {
      const [lang, weight] = key.split(":");
      return load(lang, Number(weight), chars);
    }),
  );
  return new Set(rules.flat());
}
async function preloadFonts() {
  const { default: rows } = await import("./font-index.json");
  const common = rows.filter(([path]) => path.includes("/L1_"));
  await Promise.all([
    load("latin", 400, "A"),
    ...common.map((row) => part(row, regions["zh-CN"][1], "200 900")),
  ]);
}
if (native && !window.__NEROLI_RENDER__)
  preloadFonts().catch(() => {
    progress.failed = true;
  });
