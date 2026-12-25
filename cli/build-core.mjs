import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("../native/", import.meta.url));
const output = join(root, "../src/domain/edit.wasm");
const inputs = [
  "Cargo.toml",
  "Cargo.lock",
  ...readdirSync(join(root, "src"))
    .filter((f) => f.endsWith(".rs"))
    .map((f) => "src/" + f),
];
if (
  !existsSync(output) ||
  inputs.some((f) => statSync(join(root, f)).mtimeMs > statSync(output).mtimeMs)
) {
  execFileSync(
    "cargo",
    [
      "build",
      "--locked",
      "--lib",
      "--release",
      "--target",
      "wasm32-unknown-unknown",
      "--target-dir",
      "target",
    ],
    { cwd: root, stdio: "inherit" },
  );
  copyFileSync(
    join(root, "target/wasm32-unknown-unknown/release/nerolisubs_core.wasm"),
    output,
  );
}
