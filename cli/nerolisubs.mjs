#!/usr/bin/env node
// Source-tree launcher. Installed desktop builds execute the Rust binary directly.
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const cwd = fileURLToPath(new URL("../native/", import.meta.url));
execFileSync(
  "cargo",
  [
    "build",
    "--locked",
    "--quiet",
    "--bin",
    "nerolisubs-cli",
    "--target-dir",
    "target",
  ],
  { cwd, stdio: "inherit" },
);
const exe = join(
  cwd,
  "target/debug/nerolisubs-cli" + (process.platform === "win32" ? ".exe" : ""),
);
const child = spawnSync(exe, process.argv.slice(2), { stdio: "inherit" });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
