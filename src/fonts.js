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
async function download(path, key) {
  const saved = await cache(key).catch(() => null);
  if (await valid(saved, key)) return saved;
  for (const base of sources) {
    try {
      const r = await fetch(base + path, {
        signal: AbortSignal.timeout(8500),
        referrerPolicy: "no-referrer",
      });
      if (!r.ok) continue;
      const data = await r.arrayBuffer();
      if (!(await valid(data, key))) continue;
      await cache(key, data).catch(() => {});
      return data;
    } catch {}
  }
  throw Error("字体加载失败，请检查网络后重试");
}
export function part([path, key, ranges], family, weight) {
  if (!tasks.has(key)) {
    if (progress.total === progress.done)
      Object.assign(progress, { total: 0, done: 0, failed: false });
    progress.total++;
    const job = download(path, key)
      .then(async (data) => {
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
          ");font-weight:" +
          weight +
          ";unicode-range:" +
          range +
          "}"
        );
      })
      .catch((e) => {
        progress.failed = true;
        tasks.delete(key);
        throw e;
      })
      .finally(() => progress.done++);
    tasks.set(key, job);
  }
  return tasks.get(key);
}
export async function installed(names) {
  try {
    await new FontFace(
      "Probe",
      names.map((n) => 'local("' + n + '")').join(","),
    ).load();
    return true;
  } catch {
    return false;
  }
}
const regions = {
  "zh-CN": ["sc", "Source Han Serif SC"],
  "zh-TW": ["tc", "Source Han Serif TC"],
  "zh-HK": ["hk", "Source Han Serif HC"],
  "ja-JP": ["jp", "Source Han Serif JP"],
  "ko-KR": ["kr", "Source Han Serif K"],
  latin: ["latin", "Source Serif 4"],
};
const indices = import.meta.glob("./font-*.json");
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
const probes = new Map();
async function load(lang, weight, text) {
  if (!text) return "";
  const [region, family] = regions[lang] || regions["zh-CN"];
  const suffix = weight === 500 ? "Medium" : "Regular";
  const names = [
    family + " " + suffix,
    family.replaceAll(" ", "") + "-" + suffix,
  ];
  if (weight === 400) names.push(family);
  if (region === "jp")
    names.push("Source Han Serif " + suffix, "SourceHanSerif-" + suffix);
  const key = region + weight;
  if (!probes.has(key)) probes.set(key, installed(names));
  if (await probes.get(key)) return "";
  const variable = region === "latin" || region === "sc";
  const map = await lookup(region, variable ? 0 : weight);
  const parts = new Set(
    Array.from(text, (c) => map.get(c.codePointAt(0))).filter(Boolean),
  );
  const face = region === "sc" ? "Source Han Serif SC Medium" : family;
  return (
    await Promise.all(
      [...parts].map((row) => part(row, face, variable ? "200 900" : weight)),
    )
  ).join("");
}
export async function fontCSS(stage) {
  const runs = new Map();
  for (const el of stage.querySelectorAll(
    ".lyric-en,.lyric-zh,.title-slide > div",
  )) {
    const lang = el.closest("[lang]")?.lang || "zh-CN";
    const weight = el.matches(".lyric-en,.title-en") ? 400 : 500;
    for (const ch of el.textContent) {
      if (/\s/u.test(ch)) continue;
      const id =
        (ch.codePointAt(0) < 0x3000 && !/[ᄀ-ᇿ]/u.test(ch) ? "latin" : lang) +
        ":" +
        weight;
      runs.set(id, (runs.get(id) || "") + ch);
    }
  }
  const rules = await Promise.all(
    [...runs].map(([key, text]) => {
      const [region, weight] = key.split(":");
      return load(region, Number(weight), text);
    }),
  );
  return [...new Set(rules.flatMap((s) => s.split(/(?=@font-face)/)))].join("");
}
if (native)
  Promise.all([load("latin", 400, "A"), load("zh-CN", 500, "的")]).catch(
    () => {},
  );
