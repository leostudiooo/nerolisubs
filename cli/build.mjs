import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../", import.meta.url));
const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(
  /^host: (.+)$/m,
)[1];
const suffix = process.platform === "win32" ? ".exe" : "";
mkdirSync(cwd + "src-tauri/binaries", { recursive: true });
execFileSync(
  "bun",
  [
    "build",
    "--compile",
    "--minify",
    "cli/nerolisubs.mjs",
    "--outfile",
    "src-tauri/binaries/nerolisubs-cli-" + host + suffix,
  ],
  { cwd, stdio: "inherit" },
);
