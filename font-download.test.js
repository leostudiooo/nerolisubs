import test from "node:test";
import assert from "node:assert/strict";
import { createFontDownload } from "./src/font-download.js";
const rows = Array.from({ length: 30 }, (_, i) => ["font" + i, String(i)]);
test("font downloads deduplicate and resume after in-flight writes finish", async () => {
  const seen = [];
  const job = createFontDownload(
    async () => [rows, rows],
    async (key) => {
      seen.push(key);
      job.pause();
    },
  );
  await Promise.all([job.start(), job.start()]);
  assert.equal(job.state.status, "paused");
  assert.equal(job.state.total, 30);
  assert.equal(job.state.done, 1);
  while (job.state.status === "paused") await job.start();
  assert.equal(job.state.status, "complete");
  assert.equal(new Set(seen).size, 30);
  assert.equal(seen.length, 30);
});
test("failed cache writes are retried without fetching completed files", async () => {
  let fail = true;
  const calls = [];
  const job = createFontDownload(
    async () => [rows],
    async (key) => {
      calls.push(key);
      if (fail && key === "13") throw Error("full");
    },
  );
  await job.start();
  assert.equal(job.state.status, "error");
  assert.equal(job.state.done, 29);
  fail = false;
  await job.start();
  assert.equal(job.state.status, "complete");
  assert.deepEqual(calls.slice(30), ["13"]);
});
test("offline failures stop early and preserve remaining work", async () => {
  let offline = true;
  const job = createFontDownload(
    async () => [rows],
    async () => {
      if (offline) throw Error();
    },
  );
  await job.start();
  assert.ok(job.state.failed < 30);
  assert.equal(job.state.status, "error");
  offline = false;
  await job.start();
  assert.equal(job.state.done, 30);
});
