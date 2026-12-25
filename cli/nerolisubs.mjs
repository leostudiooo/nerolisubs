#!/usr/bin/env node
// Source-tree shim for the unified Tauri executable.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const executable = join(
  root,
  "src-tauri/target/debug/nerolisubs" +
    (process.platform === "win32" ? ".exe" : ""),
);
if (!existsSync(executable)) {
  execFileSync("pnpm", ["run", "build"], { cwd: root, stdio: "inherit" });
  execFileSync("node", [join(root, "cli/build-app.mjs")], {
    cwd: root,
    stdio: "inherit",
  });
}
const result = spawnSync(executable, process.argv.slice(2), {
  cwd: process.cwd(),
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
