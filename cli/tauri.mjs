import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { versionOf } from "../src/release.js";
const args = process.argv.slice(2);
if (args[0] === "build") {
  let tag;
  if (process.env.GITHUB_REF_TYPE === "tag") tag = process.env.GITHUB_REF_NAME;
  else {
    const tags = spawnSync(
      "git",
      ["tag", "--points-at", "HEAD", "--sort=-version:refname"],
      { encoding: "utf8" },
    ).stdout;
    tag = tags
      ?.trim()
      .split("\n")
      .find((t) => versionOf(t));
  }
  if (tag) {
    const version = versionOf(tag);
    if (!version) throw Error("无效的版本标签 " + tag);
    console.log("NeroliSubs " + version);
    args.push("--config", JSON.stringify({ version }));
  }
}
const cli = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);
const result = spawnSync(process.execPath, [cli, ...args], {
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
