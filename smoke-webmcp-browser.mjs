import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { guiTools } from "./src/gui-mcp.js";
import { repo } from "./src/release.js";
const browser = await chromium.launch({
  // Use only Playwright’s isolated Chromium build.
  args: ["--enable-features=WebMCP", "--enable-blink-features=WebMCP"],
});
try {
  const p = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  p.setDefaultTimeout(6000);
  p.on("pageerror", console.error);
  p.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text());
  });
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  let hits = 0;
  const names = Object.entries({
    macos: "dmg",
    windows: "exe",
    linux: "deb",
  }).flatMap(([os, ext]) =>
    ["x86_64", "aarch64"].map(
      (arch) => "NeroliSubs-1.3.0-" + os + "-" + arch + "." + ext,
    ),
  );
  await p.route("https://api.github.com/**", (r) => {
    hits++;
    return hits === 1
      ? r.fulfill({ status: 404 })
      : r.fulfill({
          json: { tag_name: "v1.3.0", assets: names.map((name) => ({ name })) },
        });
  });
  await p.goto(process.env.NEROLI_URL || "http://127.0.0.1:4287");
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const close = async () => {
    await p.locator(".sheet .times button").click();
    await p.locator(".sheet").waitFor({ state: "hidden" });
  };
  await btn("下载桌面版").waitFor();
  assert.equal(hits, 0);
  await btn("下载桌面版").click();
  await p.getByText("桌面版尚未发布").waitFor();
  assert.equal(
    await p.locator(".sheet a").getAttribute("href"),
    repo + "/releases",
  );
  await close();
  await p.setViewportSize({ width: 920, height: 740 });
  assert.ok(await btn("下载桌面版").isVisible());
  await btn("下载桌面版").click();
  await p.getByText("NeroliSubs 1.3.0").waitFor();
  const links = await p
    .locator(".platform a")
    .evaluateAll((els) => els.map((el) => el.href));
  assert.deepEqual(
    links.sort(),
    names.map((name) => repo + "/releases/download/v1.3.0/" + name).sort(),
  );
  await close();
  console.log("Download buttons, no release, six assets PASS");
  const tools = () =>
    p.evaluate(async () =>
      (await document.modelContext.getTools()).map((t) => t.name).sort(),
    );
  const call = (name, args = {}) =>
    p.evaluate(
      async ({ name, args }) => {
        const model = document.modelContext;
        const tool = (await model.getTools()).find((t) => t.name === name);
        const result = await model.executeTool(tool, args);
        return typeof result === "string" ? JSON.parse(result) : result;
      },
      { name, args },
    );
  assert.deepEqual(await tools(), []);
  await btn("帮助").click();
  await btn("连接 WebMCP").click();
  await btn("开启 WebMCP").click();
  await btn("关闭连接").waitFor();
  assert.deepEqual(await tools(), guiTools.map((t) => t.name).sort());
  await close();
  const { id, revision } = await call("gui_read_project");
  assert.ok(id);
  const edit = {
    id,
    revision,
    operations: [{ op: "draft", text: "Test lyrics" }],
  };
  assert.equal((await call("gui_plan_operations", edit)).committed, false);
  assert.equal((await call("gui_read_draft")).total, 0);
  assert.equal((await call("gui_apply_operations", edit)).committed, true);
  assert.equal(
    (await call("gui_apply_operations", edit)).error.code,
    "STALE_GUI_REVISION",
  );
  assert.equal((await call("gui_read_draft")).total, 1);
  assert.equal((await call("gui_read_cues")).total, 0);
  assert.equal((await call("gui_read_quality")).quality, null);
  assert.equal((await call("gui_read_frame")).content[0].mimeType, "image/png");
  await p.keyboard.press("Control+z");
  assert.equal((await call("gui_read_draft")).total, 0);
  await btn("帮助").click();
  await btn("WebMCP 已开启").click();
  await btn("关闭连接").click();
  await btn("开启 WebMCP").waitFor();
  assert.deepEqual(await tools(), []);
  console.log(
    "Chromium WebMCP registration, all 7 tools, conflict, undo, teardown PASS",
  );
} finally {
  await browser.close();
}
