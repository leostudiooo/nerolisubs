import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
const from64 = (s) =>
  Uint8Array.fromBase64
    ? Uint8Array.fromBase64(s)
    : Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function to64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let s = "";
  for (let i = 0; i < bytes.length; i += 24576)
    s += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  return s;
}
const max = 256 * 1024 * 1024;
// Version 1 stores two unsigned 8-bit peaks per 1/4000 second.
const wavePath = "waveform.bin";
const maxWave = 8000 * 1801;
function checksum(bytes) {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++)
    hash = Math.imul(hash ^ bytes[i], 16777619);
  return hash >>> 0;
}
function encodeWave(wave) {
  if (
    wave?.rate !== 4000 ||
    !wave.left?.length ||
    wave.left.length !== wave.right?.length ||
    wave.left.length * 2 > maxWave
  )
    return;
  const bytes = new Uint8ClampedArray(wave.left.length * 2);
  for (let i = 0; i < wave.left.length; i++) {
    bytes[2 * i] = wave.left[i] * 255;
    bytes[2 * i + 1] = wave.right[i] * 255;
  }
  return new Uint8Array(bytes.buffer);
}
export function cachedWaveform(cache, seconds) {
  if (!cache || Math.abs(cache.length - seconds * 8000) > 400) return;
  const left = new Float32Array(cache.length / 2);
  const right = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) {
    left[i] = cache[2 * i] / 255;
    right[i] = cache[2 * i + 1] / 255;
  }
  return { left, right, rate: 4000 };
}
export function packProject(project, audio, wave) {
  const { audioBase64, ...manifest } = project;
  const assets = { version: 1 };
  const files = {};
  if (audio || audioBase64) {
    const ext =
      project.audio?.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() || "bin";
    assets.audio = "audio." + ext;
    files[assets.audio] = audio || from64(audioBase64);
  }
  if (project.background?.data) {
    const { data, ...style } = project.background;
    const match = /^data:image\/(png|jpeg|webp);base64,/i.exec(data);
    if (!match) throw Error("无效背景图片");
    assets.background = "background." + match[1].toLowerCase();
    files[assets.background] = from64(data.slice(match[0].length));
    manifest.background = style;
  }
  const peaks = audio && project.quality?.encodedAAC && encodeWave(wave);
  const size = Object.values(files).reduce((n, f) => n + f.length, 0);
  if (peaks && size + peaks.length + 16777216 <= max) {
    assets.waveform = {
      version: 1,
      source: checksum(audio),
      digest: checksum(peaks),
    };
    files[wavePath] = peaks;
  }
  const json = strToU8(
    JSON.stringify({ ...manifest, nerolisubs: 1, assets }, null, 2),
  );
  if (
    json.length > 16777216 ||
    Object.values(files).reduce((n, f) => n + f.length, json.length) > max
  )
    throw Error("工程过大");
  files["project.json"] = [json, { level: 6 }];
  return zipSync(files, { level: 0 });
}
export function readArchive(bytes, checkAudioSize) {
  const seen = new Set();
  let total = 0;
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (
        seen.has(name) ||
        !/^(waveform\.bin|project\.json|audio\.[a-z0-9]{1,10}|background\.(png|jpeg|webp))$/.test(
          name,
        )
      )
        throw Error("工程文件名异常");
      if (name === wavePath && originalSize > maxWave) return false;
      if (name.startsWith("audio.")) checkAudioSize?.(originalSize);
      seen.add(name);
      total += originalSize;
      if (total > max || (name === "project.json" && originalSize > 16777216))
        throw Error("工程过大");
      return true;
    },
  });
  if (!files["project.json"]) throw Error("缺少 project.json");
  const { assets, ...p } = JSON.parse(strFromU8(files["project.json"]));
  if (assets?.version !== 1 || !Array.isArray(p.slides))
    throw Error("不支持的工程版本");
  for (const key of ["audio", "background"]) {
    const path = assets[key];
    if (path == null) continue;
    if (
      typeof path !== "string" ||
      !path.startsWith(key + ".") ||
      !Object.hasOwn(files, path)
    )
      throw Error("缺少媒体 " + key);
    if (key === "background")
      p.background = {
        ...p.background,
        data:
          "data:image/" + path.split(".")[1] + ";base64," + to64(files[path]),
      };
  }
  const audio = assets.audio ? files[assets.audio] : undefined;
  const info = assets.waveform,
    peaks = files[wavePath];
  const cache =
    audio &&
    info?.version === 1 &&
    peaks?.length &&
    peaks.length % 2 === 0 &&
    info.source === checksum(audio) &&
    info.digest === checksum(peaks)
      ? peaks
      : undefined;
  return { project: p, audio, cache };
}

export function unpackProject(bytes, checkAudioSize) {
  const { project, audio } = readArchive(bytes, checkAudioSize);
  if (audio) project.audioBase64 = to64(audio);
  return project;
}
