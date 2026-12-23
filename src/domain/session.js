import { validateAction } from "./commands.js";
import { applyEdits, checkTimeline } from "./timeline.js";
import { editDraft } from "./draft.js";
export function checkpoint(past, future, state) {
  const { background, ...meta } = state.meta || {};
  past.push({ background, json: JSON.stringify({ ...state, meta }) });
  if (past.length > 80) past.shift();
  future.length = 0;
}
export function restore(from, to, state) {
  if (!from.length) throw Error("没有可恢复的编辑");
  checkpoint(to, [], state);
  const { background, json } = from.pop();
  const result = JSON.parse(json);
  if (background) result.meta.background = background;
  return result;
}
export function execute(
  state,
  batch,
  { duration = 0, allowEmpty = false } = {},
) {
  if (!Array.isArray(batch) || !batch.length) throw Error("请提供非空操作数组");
  let current = state;
  const past = [],
    future = [];
  for (const [i, action] of batch.entries()) {
    try {
      validateAction(action);
      const { op } = action;
      if (op === "undo" || op === "redo") {
        current =
          op === "undo"
            ? restore(past, future, current)
            : restore(future, past, current);
        continue;
      }
      checkpoint(past, future, current);
      let { editor = {}, cues } = current;
      let edit = action;
      if (["draft", "joinDraft", "splitDraft", "timeDraft"].includes(op)) {
        const result = editDraft(editor, action);
        editor = result.editor;
        edit = result.cue ? { op: "insert", cue: result.cue } : null;
      }
      if (edit) cues = applyEdits(cues, [edit]).cues;
      checkTimeline(cues, duration, true);
      current = { ...current, cues, editor };
    } catch (error) {
      throw Object.assign(
        Error("操作 " + (i + 1) + " · " + error.message, { cause: error }),
        { code: "INVALID_EDIT", index: i },
      );
    }
  }
  checkTimeline(current.cues, duration, allowEmpty);
  return current;
}
