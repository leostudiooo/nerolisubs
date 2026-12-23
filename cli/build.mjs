import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../", import.meta.url));
const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(
  /^host: (.+)$/m,
)[1];
const suffix = process.platform === "win32" ? ".exe" : "";
mkdirSync(cwd + "src-tauri/binaries", { recursive: true });
const output = cwd + "src-tauri/binaries/nerolisubs-cli-" + host + suffix;
if (process.platform === "win32" && process.arch === "arm64") {
  // Bun's Windows compiler only provides x64. Keep the helper native on ARM64.
  const { build } = await import("vite");
  const { writeFileSync } = await import("node:fs");
  const { output: chunks } = await build({
    configFile: false,
    root: cwd,
    publicDir: false,
    ssr: { noExternal: true },
    build: {
      ssr: cwd + "cli/nerolisubs.mjs",
      write: false,
      rollupOptions: { output: { format: "cjs", inlineDynamicImports: true } },
    },
  });
  const main = cwd + "src-tauri/binaries/cli.cjs";
  const config = cwd + "src-tauri/binaries/sea.json";
  writeFileSync(main, chunks[0].code.replace(/^#![^\n]*\n/, ""));
  writeFileSync(
    config,
    JSON.stringify({ main, output, disableExperimentalSEAWarning: true }),
  );
  execFileSync(process.execPath, ["--build-sea", config], {
    cwd,
    stdio: "inherit",
  });
} else {
  execFileSync(
    "bun",
    [
      "build",
      "--compile",
      "--minify",
      "cli/nerolisubs.mjs",
      "--outfile",
      output,
    ],
    { cwd, stdio: "inherit" },
  );
}
