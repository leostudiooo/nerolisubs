import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
execFileSync(
  "cargo",
  [
    "build",
    "--locked",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--features",
    "tauri/custom-protocol",
    "--bin",
    "nerolisubs",
  ],
  { cwd: root, stdio: "inherit" },
);
