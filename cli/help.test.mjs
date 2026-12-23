import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
test("CLI quickstart works offline and rejects title collisions", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "neroli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./nerolisubs.mjs", import.meta.url)), ...args],
      { cwd, encoding: "utf8" },
    );
  const data = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const info = data("help", "--json");
  assert.deepEqual(data("schema"), info.schema);
  const project = data("example");
  writeFileSync(join(cwd, "song.json"), JSON.stringify(project));
  assert.deepEqual(data("check", "song.json", "--duration", "12"), {
    count: 4,
    overlaps: 0,
    end: 11.5,
  });
  assert.equal(run("convert", "song.json", "song.srt").status, 0);
  assert.match(readFileSync(join(cwd, "song.srt"), "utf8"), /海の向こうに/);
  project.slides[1].start = 2;
  writeFileSync(join(cwd, "song.json"), JSON.stringify(project));
  const fail = run("check", "song.json", "--json");
  assert.equal(fail.status, 1);
  assert.match(JSON.parse(fail.stderr).error, /重叠/);
});
