export const repo = "https://github.com/leostudiooo/nerolisubs";
export function versionOf(tag) {
  const m =
    /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(
      tag,
    );
  return m?.[1];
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
  const ext = { macos: "dmg", windows: "exe", linux: "deb" }[current.os];
  const name =
    "NeroliSubs-" + version + "-" + current.os + "-" + current.arch + "." + ext;
  const path = release.assets?.some((a) => a.name === name)
    ? "/releases/download/" + tag + "/" + name
    : "/releases/tag/" + tag;
  return { version, path };
}
