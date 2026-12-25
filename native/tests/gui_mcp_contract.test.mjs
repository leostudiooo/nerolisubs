import test from "node:test";
import assert from "node:assert/strict";
import { liveProject } from "../../src/domain/live.js";
import { runGuiTool } from "../../src/gui-mcp.js";
import { checkpoint } from "../../src/domain/session.js";

function initialState() {
  return {
    cues: [
      { type: "lyric", start: 0, end: 1000, lines: [{ zh: "甲" }] },
      { type: "lyric", start: 1000, end: 2000, lines: [{ zh: "乙" }] },
    ],
    editor: { draft: "", joins: [], mode: "zh", limit: 5 },
    meta: { title: "gui-contract" },
  };
}

function guiHarness(initial = initialState()) {
  let document = structuredClone(initial);
  const savedJson = JSON.stringify(document);
  const history = { past: [], future: [{ redoSentinel: true }] };
  let commits = 0;
  let dirty = false;
  const session = liveProject({
    id: "gui-contract-session",
    read: () => document,
    commit(next) {
      commits++;
      checkpoint(history.past, history.future, document);
      document = next;
      dirty = JSON.stringify(document) !== savedJson;
    },
  });
  return {
    session,
    history,
    get document() {
      return document;
    },
    get commits() {
      return commits;
    },
    get dirty() {
      return dirty;
    },
  };
}

const context = () => ({});

test("GUI MCP apply 形成一个历史节点、清空 redo 并标记 dirty", async () => {
  const gui = guiHarness();
  const payload = {
    ...gui.session.version(),
    operations: [{ op: "retime", index: 0, start: 100, end: 800 }],
  };

  const result = await runGuiTool(
    gui.session,
    context,
    null,
    "gui_apply_operations",
    payload,
  );

  assert.equal(result.committed, true);
  assert.equal(result.source, "mcp", "GUI MCP apply 应以 mcp 记录操作来源");
  assert.equal(gui.commits, 1, "整批 MCP apply 只能提交一次");
  assert.equal(
    gui.history.past.length,
    1,
    "整批 MCP apply 只能形成一个撤销节点",
  );
  assert.equal(
    gui.history.future.length,
    0,
    "成功的 GUI MCP apply 必须清空 redo 分支",
  );
  assert.equal(gui.dirty, true, "成功的 GUI MCP apply 必须把工程标记为未保存");
  assert.equal(gui.document.cues[0].start, 100);
  assert.equal(gui.document.cues[0].end, 800);
  assert.equal(gui.session.version().revision, 1);
});

test("GUI MCP plan 不改变文档、历史、redo 或 dirty", async () => {
  const gui = guiHarness();
  const before = structuredClone(gui.document);
  const payload = {
    ...gui.session.version(),
    operations: [{ op: "retime", index: 0, start: 100, end: 800 }],
  };

  const result = await runGuiTool(
    gui.session,
    context,
    null,
    "gui_plan_operations",
    payload,
  );

  assert.equal(result.committed, false);
  assert.equal(gui.commits, 0);
  assert.equal(gui.history.past.length, 0);
  assert.equal(gui.history.future.length, 1);
  assert.equal(gui.dirty, false);
  assert.deepEqual(gui.document, before);
});

test("失败的 GUI MCP apply 原子回滚；过期 revision 不改变历史或 dirty", async () => {
  const gui = guiHarness();
  const before = structuredClone(gui.document);
  const version = gui.session.version();

  await assert.rejects(
    () =>
      runGuiTool(gui.session, context, null, "gui_apply_operations", {
        ...version,
        operations: [
          { op: "retime", index: 0, start: 100, end: 800 },
          { op: "remove", index: 99 },
        ],
      }),
    (error) => error.code === "INVALID_EDIT",
  );
  assert.deepEqual(gui.document, before);
  assert.equal(gui.commits, 0);
  assert.equal(gui.history.past.length, 0);
  assert.equal(gui.history.future.length, 1);
  assert.equal(gui.dirty, false);

  const accepted = {
    ...version,
    operations: [{ op: "retime", index: 0, start: 100, end: 800 }],
  };
  await runGuiTool(
    gui.session,
    context,
    null,
    "gui_apply_operations",
    accepted,
  );
  const committedDocument = structuredClone(gui.document);
  assert.equal(gui.history.past.length, 1);
  assert.equal(gui.dirty, true);

  await assert.rejects(
    () =>
      runGuiTool(gui.session, context, null, "gui_apply_operations", accepted),
    (error) => error.code === "STALE_GUI_REVISION",
  );
  assert.deepEqual(gui.document, committedDocument);
  assert.equal(gui.commits, 1);
  assert.equal(gui.history.past.length, 1);
  assert.equal(gui.history.future.length, 0);
  assert.equal(gui.dirty, true);
});
