import { readArchive, packProject, unpackProject } from "./src/archive.js";
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const cwd = mkdtempSync(join(tmpdir(), "nerolisubs-"));
const file = (n) => join(cwd, n);
const cli = (...args) =>
  execFileSync(process.execPath, [resolve("cli/nerolisubs.mjs"), ...args], {
    cwd,
  });
const b = await chromium.launch({ channel: "chrome" });
try {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=4",
    file("song.wav"),
  ]);
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:s=640x360",
    "-frames:v",
    "1",
    file("stage.png"),
  ]);
  writeFileSync(file("words.txt"), "未完成文稿");
  writeFileSync(
    file("in.srt"),
    "1\n00:00:00,000 --> 00:00:01,000\n灯光\n\n2\n00:00:01,000 --> 00:00:02,000\n潮声",
  );
  cli(
    "pack",
    "in.srt",
    "a.json",
    "--audio",
    "song.wav",
    "--background",
    "stage.png",
    "--draft",
    "words.txt",
    "--layout",
    "led",
    "--mask",
    "off",
  );
  const small = cli("inspect", "a.json");
  assert.ok(small.length < 3000);
  writeFileSync(file("patch.json"), small);
  cli(
    "edit",
    "a.json",
    "b.json",
    "--patch",
    "patch.json",
    "--group",
    "1-2",
    "--shift",
    "0.25",
  );
  const p = await b.newPage();
  p.setDefaultTimeout(6000);
  p.on("pageerror", console.error);
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  await p.goto(process.env.NEROLI_URL || "http://localhost:5289");
  const editor = p.locator("textarea.draft");
  const dot = p.locator(".unsaved-dot");
  assert.equal(await dot.count(), 0);
  for (const key of ["Control+s", "Meta+s"]) {
    await editor.fill(key + "快捷键测试");
    await dot.waitFor();
    const pending = p.waitForEvent("download");
    await p.keyboard.press(key);
    const archive = await pending;
    assert.match(archive.suggestedFilename(), /\.nsubs$/);
    assert.equal(
      unpackProject(readFileSync(await archive.path())).editor.draft,
      key + "快捷键测试",
    );
    await dot.waitFor({ state: "detached" });
  }
  const captured = (options) =>
    p.evaluate(
      (options) =>
        !document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: "KeyS",
            ctrlKey: true,
            cancelable: true,
            bubbles: true,
            ...options,
          }),
        ),
      options,
    );
  let extra = 0;
  p.on("download", () => extra++);
  assert.ok(await captured({ repeat: true }));
  assert.ok(await captured({ isComposing: true }));
  assert.equal(await captured({ altKey: true }), false);
  await p.getByLabel("导出", { exact: true }).click();
  await p.locator(".sheet").waitFor();
  assert.equal(await p.getByText("NeroliSubs 工程").count(), 0);
  assert.ok(await captured({}));
  await p.locator(".sheet .times button").click();
  await p.locator(".sheet").waitFor({ state: "hidden" });
  assert.equal(extra, 0);
  await p.reload();
  await p.locator("input[type=file]").first().setInputFiles(file("b.json"));
  await p.locator('.qc[data-state="report"]').waitFor();
  await p
    .locator(".filename")
    .filter({ hasText: /^song(\.fixed)?\.m4a$/ })
    .waitFor();
  const download = p.waitForEvent("download");
  await p.getByText("保存工程", { exact: true }).click();
  await (await download).saveAs(file("saved.nsubs"));
  const data = unpackProject(readFileSync(file("saved.nsubs")));
  assert.equal(data.editor.draft, "未完成文稿");
  assert.equal(data.layout, "led");
  assert.equal(data.background.mask, false);
  assert.equal(data.slides[0].start, 0.25);
  assert.equal(data.slides[0].lines.length, 2);
  assert.ok(readArchive(readFileSync(file("saved.nsubs"))).cache?.length);
  await p.reload();
  await p.evaluate(() => {
    window.waveStages = [];
    new MutationObserver(() => {
      const text = document.querySelector("#audio-stage")?.textContent;
      if (text) window.waveStages.push(text);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles(file("saved.nsubs"));
  await p.locator('.qc[data-state="report"]').waitFor();
  assert.ok(
    (await p.evaluate(() => window.waveStages)).every(
      (stage) => !stage.includes("生成波形"),
    ),
  );
  assert.equal(await p.locator(".clip").count(), 1);
  assert.equal(data.quality.encodedAAC, true);
  cli("extract", "saved.nsubs", "copy.m4a", "--asset", "audio");
  assert.deepEqual(
    readFileSync(file("copy.m4a")),
    Buffer.from(data.audioBase64, "base64"),
  );
  assert.equal(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name",
        "-of",
        "csv=p=0",
        file("copy.m4a"),
      ],
      { encoding: "utf8" },
    ).trim(),
    "aac",
  );
  cli("extract", "saved.nsubs", "copy.png", "--asset", "background");
  assert.deepEqual(
    readFileSync(file("copy.png")),
    readFileSync(file("stage.png")),
  );
  cli("edit", "saved.nsubs", "split.json", "--split", "1");
  assert.equal(JSON.parse(cli("check", "split.json")).count, 2);
  cli("init", "empty.nsubs");
  writeFileSync(
    file("ops.json"),
    JSON.stringify([{ op: "draft", text: "只有文稿" }]),
  );
  cli("edit", "empty.nsubs", "draft.nsubs", "--ops", "ops.json");
  assert.equal(
    JSON.parse(cli("inspect", "draft.nsubs")).editor.draft,
    "只有文稿",
  );
  console.log("Project roundtrip passed");

  // Exercise the desktop bridge for both cold starts and subsequent open events.
  const desktop = await b.newPage();
  desktop.setDefaultTimeout(6000);
  await desktop.addInitScript(
    (first) => {
      window.queued = first;
      window.accepted = 0;
      window.__TAURI_INTERNALS__ = {
        transformCallback(fn) {
          window.handlers ??= [];
          return window.handlers.push(fn) - 1;
        },
        async invoke(cmd, args, options) {
          if (cmd === "desktop_info")
            return { version: "1.0.0", os: "macos", arch: "aarch64" };
          if (cmd === "plugin:event|listen") {
            window.listener = args.event;
            if (args.event === "neroli-request-close")
              window.emitClose = window.handlers[args.handler];
            else window.emitOpen = window.handlers[args.handler];
            return 42;
          }
          if (cmd === "external_project") {
            const bytes = window.queued;
            window.queued = [];
            return new Uint8Array(bytes).buffer;
          }
          if (cmd === "accept_project") window.accepted++;
          if (cmd === "confirm_exit") window.exited = true;
          if (cmd === "save_project") {
            if (window.cancelSave) return false;
            window.saved = {
              as: options.headers["x-save-as"],
              bytes: Array.from(args),
            };
            return true;
          }
        },
      };
    },
    Array.from(readFileSync(file("draft.nsubs"))),
  );
  await desktop.route("https://api.github.com/**", (r) =>
    r.fulfill({ status: 404 }),
  );
  await desktop.goto(p.url());
  await desktop.getByText("只有文稿", { exact: true }).waitFor();
  assert.equal(
    await desktop.evaluate(() => window.listener),
    "neroli-open-project",
  );
  await desktop.getByTitle("帮助").click();
  await desktop.getByText("新手教程", { exact: true }).waitFor();
  await desktop.evaluate(
    (next) => {
      window.queued = next;
      window.emitOpen();
    },
    Array.from(packProject({ slides: [], editor: { draft: "第二个工程" } })),
  );
  assert.equal(await desktop.evaluate(() => window.accepted), 1);
  await desktop.locator(".sheet .times button").click();
  await desktop.locator(".sheet").waitFor({ state: "hidden" });
  await desktop.getByText("第二个工程", { exact: true }).waitFor();
  await desktop.waitForFunction(() => window.accepted === 2);
  await desktop.keyboard.press("Control+s");
  await desktop.waitForFunction(() => window.saved);
  const saved = await desktop.evaluate(() => window.saved);
  assert.equal(saved.as, "0");
  assert.equal(
    unpackProject(Uint8Array.from(saved.bytes)).editor.draft,
    "第二个工程",
  );
  await desktop.keyboard.press("Meta+Shift+s");
  await desktop.waitForFunction(() => window.saved.as === "1");
  await desktop.getByLabel("保存工程", { exact: true }).click();
  await desktop.waitForFunction(() => window.saved.as === "0");
  const dirty = () =>
    desktop.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  assert.equal(await dirty(), false);
  await desktop.getByTitle("编辑文稿").click();
  const draft = desktop.locator("textarea.draft");
  await draft.fill("改动");
  assert.equal(await dirty(), true);
  await draft.fill("第二个工程");
  assert.equal(await dirty(), false);
  await draft.fill("改动");
  const close = () =>
    desktop.evaluate(() => {
      window.emitClose();
    });
  const button = (name) => desktop.getByRole("button", { name, exact: true });
  await close();
  await button("取消").click();
  await desktop.getByText("改动", { exact: true }).waitFor();
  await desktop.evaluate(() => (window.cancelSave = true));
  await close();
  await button("保存").click();
  assert.equal(await dirty(), true);
  assert.equal(await desktop.evaluate(() => !!window.exited), false);
  await desktop.evaluate(() => (window.cancelSave = false));
  await close();
  await button("保存").click();
  await desktop.waitForFunction(() => window.exited);
  assert.equal(
    unpackProject(
      Uint8Array.from(await desktop.evaluate(() => window.saved.bytes)),
    ).editor.draft,
    "改动",
  );
  console.log("Desktop open, save and close bridge passed");
} finally {
  await b.close();
  rmSync(cwd, { recursive: true, force: true });
}
