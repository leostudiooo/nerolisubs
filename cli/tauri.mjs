import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { versionOf } from "../src/release.js";
const args = process.argv.slice(2);
const config = {};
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
    config.version = version;
  }
}
if (process.platform === "darwin" && ["build", "bundle"].includes(args[0])) {
  const output = fileURLToPath(
    new URL("../src-tauri/gen/mac-icon/", import.meta.url),
  );
  mkdirSync(output, { recursive: true });
  const compiled =
    process.env.NEROLI_STATIC_MAC_ICON !== "1" &&
    spawnSync(
      "xcrun",
      [
        "actool",
        "--compile",
        output,
        "--platform",
        "macosx",
        "--minimum-deployment-target",
        "11.0",
        "--app-icon",
        "NeroliSubs",
        "--output-partial-info-plist",
        output + "Info.plist",
        fileURLToPath(new URL("../artwork/NeroliSubs.icon", import.meta.url)),
      ],
      { stdio: "inherit" },
    );
  const layered =
    compiled.status === 0 &&
    ["Assets.car", "NeroliSubs.icns", "Info.plist"].every((name) =>
      existsSync(output + name),
    );
  const plist = output + (layered ? "Info.plist" : "Static.plist");
  if (!layered) {
    console.warn("未编译分层图标，使用静态 icon.icns");
    writeFileSync(plist, '<plist version="1.0"><dict/></plist>');
  }
  spawnSync("plutil", ["-remove", "CFBundleDocumentTypes", plist]);
  execFileSync("plutil", [
    "-insert",
    "CFBundleDocumentTypes",
    "-json",
    JSON.stringify([
      {
        CFBundleTypeExtensions: ["nsubs"],
        CFBundleTypeName: "NeroliSubs Project",
        CFBundleTypeRole: "Editor",
        CFBundleTypeIconFile: "nsubs.icns",
        LSHandlerRank: "Default",
        LSItemContentTypes: ["studio.neroli.nerolisubs.nsubs"],
      },
    ]),
    plist,
  ]);
  config.bundle = {
    ...(layered
      ? { icon: ["icons/icon.png", output + "NeroliSubs.icns"] }
      : {}),
    macOS: {
      infoPlist: plist,
      files: {
        ...(layered ? { "Resources/Assets.car": output + "Assets.car" } : {}),
        "Resources/nsubs.icns": fileURLToPath(
          new URL("../src-tauri/icons/nsubs.icns", import.meta.url),
        ),
      },
    },
  };
}
if (Object.keys(config).length) args.push("--config", JSON.stringify(config));
const cli = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);
const result = spawnSync(process.execPath, [cli, ...args], {
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
