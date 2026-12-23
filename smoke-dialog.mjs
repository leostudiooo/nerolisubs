import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  await p.goto(process.env.NEROLI_URL || "http://127.0.0.1:5178");
  await p.locator(".draft").waitFor();
  const results = await p.evaluate(async () => {
    const results = [];
    const record = async (action, ms) => {
      const frames = new Set();
      action();
      const start = performance.now();
      do {
        await new Promise(requestAnimationFrame);
        const dialog = document.querySelector(".v-dialog .sheet");
        if (!dialog?.offsetHeight) continue;
        const r = dialog.getBoundingClientRect();
        frames.add(
          [
            dialog.querySelector("h3")?.textContent,
            Math.round(r.width),
            Math.round(r.height),
          ].join("/"),
        );
      } while (performance.now() - start < ms);
      results.push([...frames]);
    };
    const open = () => document.querySelector('[title="语言与设置"]').click();
    const close = () =>
      document.querySelector('.sheet [aria-label="关闭"]').click();
    await record(open, 350);
    await record(close, 280);
    await record(open, 350);
    await record(
      () =>
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape" })),
      280,
    );
    await record(open, 350);
    await record(close, 280);
    return results;
  });
  console.log(results);
  const full = results[0].at(-1);
  assert.ok(full?.startsWith("项目设置/"));
  for (const [i, frames] of results.entries()) {
    if (i % 2 === 0) assert.deepEqual(frames, [full]);
    else assert.ok(frames.every((frame) => frame === full));
  }
  assert.equal(await p.locator(".v-dialog:visible").count(), 0);
  for (const [width, height] of [
    [1320, 850],
    [900, 650],
  ]) {
    await p.setViewportSize({ width, height });
    await p.locator('[title="语言与设置"]').click();
    await p.locator(".sheet .advanced summary").click();
    const limit = p.locator('.advanced input[type="number"]');
    await limit.focus();
    const notches = p.locator(
      ".sheet .v-field--variant-outlined .v-field__outline__notch",
    );
    assert.equal(await notches.count(), 7);
    assert.ok(
      await notches.evaluateAll((nodes) =>
        nodes.every((node) => {
          const edge = getComputedStyle(node, "::after");
          return (
            edge.boxSizing === "border-box" &&
            parseFloat(edge.height) === node.offsetHeight
          );
        }),
      ),
    );
    if (process.env.DIALOG_CAPTURE)
      await p
        .locator(".sheet")
        .screenshot({ path: `output/import-check/settings-${width}.png` });
    await p.locator(".sheet .v-select").first().click();
    await p
      .getByRole("option", { name: "中文", exact: true })
      .click({ timeout: 3000 });
    await limit.fill("6");
    await p.getByRole("button", { name: "完成", exact: true }).click();
    await p.locator('[title="语言与设置"]').click();
    await p.locator(".sheet .advanced summary").click();
    assert.equal(await limit.inputValue(), "6");
    await p.keyboard.press("Escape");
    await p.locator(".v-dialog").waitFor({ state: "detached" });
  }
} finally {
  await browser.close();
}
