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
export function packProject(project, audio) {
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
export function unpackProject(bytes, checkAudioSize) {
  const seen = new Set();
  let total = 0;
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (
        seen.has(name) ||
        !/^(project\.json|audio\.[a-z0-9]{1,10}|background\.(png|jpeg|webp))$/.test(
          name,
        )
      )
        throw Error("工程文件名异常");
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
    const data = to64(files[path]);
    if (key === "audio") p.audioBase64 = data;
    else
      p.background = {
        ...p.background,
        data: "data:image/" + path.split(".")[1] + ";base64," + data,
      };
  }
  return p;
}
