import test from "node:test";
import assert from "node:assert/strict";
import { liveProject } from "./src/domain/live.js";
import { runGuiTool } from "./src/gui-mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  mkdtemp,
  rm,
  readdir,
  readFile,
  writeFile,
  unlink,
  rename,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("live MCP discovery, plan, conflict and atomic apply", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "neroli-test-"));
  const client = new Client({ name: "test", version: "1" });
  let state = {
    cues: [{ type: "blank", start: 0, end: 200 }],
    editor: { draft: "abc", joins: [], mode: "auto" },
    meta: { audioBase64: "hidden" },
  };
  let commits = 0;
  const session = liveProject({
    id: "s",
    read: () => state,
    commit: (s) => {
      state = s;
      commits++;
    },
  });
  let running = true;
  async function serve() {
    while (running) {
      for (const file of await readdir(dir)) {
        if (!file.endsWith(".req")) continue;
        const path = join(dir, file);
        const { name, args } = JSON.parse(await readFile(path, "utf8"));
        await unlink(path);
        let result;
        try {
          result = {
            value: await runGuiTool(session, () => ({}), null, name, args),
          };
        } catch (e) {
          result = { error: { code: e.code, message: e.message } };
        }
        await writeFile(path + ".tmp", JSON.stringify(result));
        await rename(path + ".tmp", path.slice(0, -3) + "res");
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  const task = serve();
  t.after(async () => {
    running = false;
    await task;
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  const binary = process.env.NEROLI_TEST_BIN;
  await client.connect(
    new StdioClientTransport({
      command: binary || process.execPath,
      args: [...(binary ? [] : ["cli/nerolisubs.mjs"]), "mcp", dir],
    }),
  );
  assert.equal((await client.listTools()).tools.length, 7);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  assert.equal(
    (await call("gui_read_project")).structuredContent.meta.audioBase64,
    undefined,
  );
  assert.equal(
    (await call("gui_read_cues", { limit: 1 })).structuredContent.items[0].index,
    0,
  );
  const args = {
    ...session.version(),
    operations: [{ op: "retime", index: 0, start: 50, end: 300 }],
  };
  assert.equal(
    (await call("gui_plan_operations", args)).structuredContent.changes.cues.count,
    1,
  );
  assert.equal(commits, 0);
  session.changed();
  assert.match((await call("gui_apply_operations", args)).content[0].text, /STALE_GUI_REVISION/);
  args.revision++;
  assert.equal(
    (
      await call("gui_apply_operations", {
        ...args,
        operations: [...args.operations, { op: "remove", index: 99 }],
      })
    ).isError,
    true,
  );
  assert.equal(state.cues[0].start, 0);
  assert.equal((await call("gui_apply_operations", args)).structuredContent.revision, 2);
  assert.equal(commits, 1);
});
