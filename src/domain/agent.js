import { operations } from "./commands.js";
import { draftModel } from "../formats.js";
import { draftGroups } from "./draft.js";

const index = { type: "integer", minimum: 0 };
const page = {
  offset: index,
  limit: { ...index, minimum: 1, maximum: 100 },
  search: { type: "string" },
};
const edit = {
  id: { type: "string" },
  revision: index,
  operations: { ...operations, maxItems: 100 },
};
function tool(name, description, properties = {}, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: { readOnlyHint: name !== "apply", openWorldHint: false },
  };
}
export const agentTools = [
  tool(
    "project",
    "读取未保存工程摘要、版本、播放头、选区。时间为毫秒，索引从零开始。",
  ),
  tool("cues", "分页查找字幕及标题，返回原始索引。默认 25 条。", page),
  tool(
    "draft",
    "分页查找未打轴文稿组，index 用于 timeDraft、joinDraft、splitDraft。",
    page,
  ),
  tool("quality", "读取导入时的音频质检报告。"),
  tool("frame", "查看指定毫秒的实际字幕画面和溢出提示。省略 at 使用播放头。", {
    at: index,
  }),
  tool(
    "plan",
    "预演整批修改，不改变工程。歌词 lines 为 [{en:原文,zh:译文}]。undo/redo 仅限批内。",
    edit,
    Object.keys(edit),
  ),
  tool(
    "apply",
    "提交预演过的操作，GUI 可一次撤销。版本过期时重读并重新预演。",
    edit,
    Object.keys(edit),
  ),
];

function groups({ draft = "", mode, joins = [] }) {
  const { units } = draftModel(draft, mode);
  return draftGroups(units, joins);
}
function diff(before, after) {
  let count = 0;
  const samples = [];
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (JSON.stringify(before[index]) === JSON.stringify(after[index]))
      continue;
    count++;
    if (samples.length < 8)
      samples.push({
        index,
        before: before[index] ?? null,
        after: after[index] ?? null,
      });
  }
  return { count, samples };
}
export async function runAgent(session, context, frame, name, args = {}) {
  const version = session.version();
  const { quality, ...position } = context();
  if (name === "quality") return { ...version, quality };
  if (name === "frame") {
    const at = args.at ?? position.playhead;
    const result = await frame(at);
    return {
      ...version,
      at,
      ...result,
      stale: session.version().revision !== version.revision,
    };
  }
  const { state } = session.snapshot();
  const { cues, editor, meta } = state;
  if (name === "project")
    return {
      ...version,
      ...position,
      meta,
      mode: editor.mode,
      limit: editor.limit,
      cues: cues.length,
      groups: groups(editor).length,
      quality: quality?.level ?? null,
    };
  if (name === "cues" || name === "draft") {
    const { offset = 0, limit = 25, search = "" } = args;
    const items = (name === "cues" ? cues : groups(editor))
      .map((item, index) => ({ index, item }))
      .filter(
        ({ item }) =>
          !search ||
          JSON.stringify(item).toLowerCase().includes(search.toLowerCase()),
      );
    return {
      ...version,
      total: items.length,
      next: offset + limit < items.length ? offset + limit : null,
      items: items.slice(offset, offset + limit),
    };
  }
  if (name !== "plan" && name !== "apply") throw Error("未知操作");
  const next = session.apply(args, true);
  const changes = {
    cues: diff(cues, next.cues),
    draft: diff(groups(editor), groups(next.editor)),
  };
  const committed = name === "apply";
  return { ...(committed ? session.apply(args) : version), committed, changes };
}
