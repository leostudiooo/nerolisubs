import test from "node:test";
import assert from "node:assert/strict";
import { registerTools } from "../../src/webmcp.js";
import { guiTools, runGuiTool } from "../../src/gui-mcp.js";
import { liveProject } from "../../src/domain/live.js";

test("WebMCP registration, validation, preview, commit, conflict and teardown without Chrome", async () => {
  const tools = new Map();
  const controller = new AbortController();
  const model = {
    registerTool(tool, { signal }) {
      tools.set(tool.name, tool);
      signal.addEventListener("abort", () => tools.delete(tool.name));
    },
  };
  let state = { cues: [], editor: { mode: "zh", draft: "", joins: [] } };
  const session = liveProject({
    id: "web",
    read: () => state,
    commit: (next) => {
      state = next;
    },
  });
  await registerTools(model, controller.signal, async (name, args) => {
    try {
      return {
        value: await runGuiTool(
          session,
          () => ({}),
          async () => ({ png: "fixture" }),
          name,
          args,
        ),
      };
    } catch (error) {
      return { error };
    }
  });
  assert.deepEqual(
    [...tools.keys()],
    guiTools.map((t) => t.name),
  );
  const read = tools.get("gui_read_project");
  const { id, revision } = await read.execute();
  const edit = { id, revision, operations: [{ op: "draft", text: "示例" }] };
  const apply = tools.get("gui_apply_operations");
  await assert.rejects(apply.execute({}));
  assert.equal(
    (await tools.get("gui_plan_operations").execute(edit)).committed,
    false,
  );
  assert.equal((await tools.get("gui_read_draft").execute()).total, 0);
  assert.equal((await apply.execute(edit)).committed, true);
  assert.equal((await apply.execute(edit)).error.code, "STALE_GUI_REVISION");
  assert.equal((await tools.get("gui_read_draft").execute()).total, 1);
  assert.equal(
    (await tools.get("gui_read_frame").execute()).content[0].mimeType,
    "image/png",
  );
  controller.abort();
  assert.equal(tools.size, 0);
  await assert.rejects(read.execute(), { name: "AbortError" });
});
