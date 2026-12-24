import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

export async function checkAudioDrop(browser, url, wav) {
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  p.on("pageerror", console.error);
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text());
  });
  await p.addInitScript(() =>
    localStorage.setItem("nerolisubs.intro.v1", "seen"),
  );
  let downloads = 0;
  await p.route("**/ffmpeg-core.wasm", (route) => {
    downloads++;
    return route.fulfill({
      path: fileURLToPath(import.meta.resolve("@ffmpeg/core/wasm")),
      contentType: "application/wasm",
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await p.route("**/qc-*.wasm.bin", (route) => route.abort());
  await p.goto(url);
  const app = p.locator(".v-application");
  const data = wav.toString("base64");
  const drop = (name, bytes = data) =>
    app.evaluate(
      (el, { name, bytes }) => {
        const dt = new DataTransfer();
        dt.items.add(
          new File(
            [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
            name + ".wav",
            { type: "audio/wav" },
          ),
        );
        el.dispatchEvent(
          new DragEvent("drop", {
            dataTransfer: dt,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      { name, bytes },
    );
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const ready = async (name) => {
    await p.locator(".filename").filter({ hasText: name }).waitFor();
    await p.locator('.qc[data-state="report"]').waitFor();
  };
  await p.locator(".draft").waitFor();
  await drop("first");
  await ready("first");
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "test.srt",
      mimeType: "text/plain",
      buffer: Buffer.from("1\n00:00:00,100 --> 00:00:00,500\n甲"),
    });
  const clip = p.locator(".clip");
  await clip.first().waitFor();
  await drop("second");
  await click("取消");
  await ready("first");
  await drop("second");
  await click("替换音频");
  await ready("second");
  assert.equal(await clip.count(), 1);
  await drop("third");
  await click("新建工程");
  await p.locator("#unsaved-title").waitFor();
  await click("取消");
  await ready("second");
  await drop("broken", "AAAA");
  await click("新建工程");
  await click("不保存");
  await p.getByText(/质检失败/).waitFor();
  await ready("second");
  assert.equal(await clip.count(), 1);
  await drop("third");
  await click("新建工程");
  await click("不保存");
  await ready("third");
  assert.equal(await clip.count(), 0);
  assert.equal(await p.locator(".draft").inputValue(), "");
  assert.equal(downloads, 1);
  console.log("Audio drop choices and mirror reuse passed");
  await p.close();
}
