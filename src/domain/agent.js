import { draftModel } from "../formats.js";
import { draftGroups } from "./draft.js";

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
