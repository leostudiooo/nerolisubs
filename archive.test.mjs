import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, zipSync } from "fflate";
import { packProject, unpackProject } from "./src/archive.js";
test("binary project preserves media and draft without duplicating inline bytes", () => {
  const p = {
    nerolisubs: 1,
    slides: [],
    editor: { draft: "花\nはな" },
    audio: "./歌.m4a",
    audioBase64: "AAH/Ag==",
    background: { mask: false, data: "data:image/png;base64,AwQF" },
  };
  const archive = packProject(p);
  const files = unzipSync(archive);
  assert.deepEqual([...files["audio.m4a"]], [0, 1, 255, 2]);
  assert.deepEqual([...files["background.png"]], [3, 4, 5]);
  assert.doesNotMatch(
    new TextDecoder().decode(files["project.json"]),
    /base64/i,
  );
  assert.deepEqual(unpackProject(archive), p);
  delete files["audio.m4a"];
  assert.throws(() => unpackProject(zipSync(files)), /缺少媒体/);
});
