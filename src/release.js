export const repo = "https://github.com/leostudiooo/nerolisubs";
export function versionOf(tag) {
  const m =
    /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(
      tag,
    );
  return m?.[1];
}
export async function latestRelease() {
  const response = await fetch(
    "https://api.github.com/repos/leostudiooo/nerolisubs/releases/latest",
    {
      signal: AbortSignal.timeout(9000),
      cache: "no-cache",
      referrerPolicy: "no-referrer",
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw Error("无法获取版本信息");
  return response.json();
}
export function installers(release) {
  const tag = release?.tag_name;
  const version = versionOf(tag);
  if (!version || version.includes("-") || release.draft || release.prerelease)
    return [];
  const result = [];
  for (const [os, ext] of Object.entries({
    macos: "dmg",
    windows: "exe",
    linux: "deb",
  })) {
    for (const arch of ["aarch64", "x86_64"]) {
      const name = "NeroliSubs-" + version + "-" + os + "-" + arch + "." + ext;
      if (release.assets?.some((a) => a.name === name))
        result.push({
          os,
          arch,
          version,
          path: "/releases/download/" + tag + "/" + name,
        });
    }
  }
  return result;
}
export function updateFor(current, release) {
  const tag = release.tag_name;
  const version = versionOf(tag);
  if (!version || version.includes("-") || release.draft || release.prerelease)
    return null;
  const [base, pre] = current.version.split("-");
  const old = base.split(".").map(Number),
    next = version.split(".").map(Number);
  const diff = next.findIndex((n, i) => n !== old[i]);
  if (diff < 0 ? !pre : next[diff] < old[diff]) return null;
  const match = installers(release).find(
    (a) => a.os === current.os && a.arch === current.arch,
  );
  return { version, path: match?.path ?? "/releases/tag/" + tag };
}
