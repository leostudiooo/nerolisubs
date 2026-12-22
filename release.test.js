import test from "node:test";
import assert from "node:assert/strict";
import { versionOf, updateFor } from "./src/release.js";
test("release tags and native asset selection", () => {
  assert.equal(versionOf("v1.10.2"), "1.10.2");
  assert.equal(versionOf("1.0.0-beta.2"), "1.0.0-beta.2");
  assert.equal(versionOf("v1.2.3/other"), undefined);
  for (const [os, ext] of Object.entries({
    macos: "dmg",
    windows: "exe",
    linux: "deb",
  }))
    for (const arch of ["x86_64", "aarch64"]) {
      const name = "NeroliSubs-1.10.2-" + os + "-" + arch + "." + ext;
      const current = { os, arch, version: "1.9.9" };
      const release = { tag_name: "v1.10.2", assets: [{ name }] };
      assert.equal(
        updateFor(current, release).path,
        "/releases/download/v1.10.2/" + name,
      );
      for (const version of ["1.10.2", "2.0.0"])
        assert.equal(updateFor({ ...current, version }, release), null);
      assert.equal(updateFor(current, { ...release, prerelease: true }), null);
      assert.equal(
        updateFor(current, { ...release, assets: [] }).path,
        "/releases/tag/v1.10.2",
      );
    }
});
