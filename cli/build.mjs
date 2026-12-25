import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const cwd = fileURLToPath(new URL("../", import.meta.url));
const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(
  /^host: (.+)$/m,
)[1];
const suffix = process.platform === "win32" ? ".exe" : "";
const target = join(cwd, "native/target");
execFileSync(
  "cargo",
  [
    "build",
    "--manifest-path",
    "native/Cargo.toml",
    "--locked",
    "--release",
    "--bin",
    "nerolisubs-cli",
    "--target-dir",
    target,
  ],
  { cwd, stdio: "inherit" },
);
mkdirSync(cwd + "src-tauri/binaries", { recursive: true });
copyFileSync(
  join(target, "release/nerolisubs-cli" + suffix),
  cwd + "src-tauri/binaries/nerolisubs-cli-" + host + suffix,
);
