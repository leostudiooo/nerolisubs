import { transform } from "./transform.js";
import { pairs, draftModel } from "../formats.js";
export function draftGroups(units, joins = []) {
  const result = [];
  const joined = new Set(joins);
  units.forEach((text, i) => {
    if (!i || !joined.has(i)) result.push({ first: i, parts: [] });
    result.at(-1).parts.push(text);
  });
  return result;
}
export const draftLines = (g, mode) =>
  g.parts.flatMap((text) => pairs(text, mode));
export function serializeDraft(groups, mode = "auto") {
  return groups
    .flatMap((group) => group.parts)
    .join(mode.includes("-") ? "\n\n" : "\n");
}
function withGroups(editor, groups) {
  const joins = [];
  let index = 0;
  for (const { parts } of groups) {
    for (let i = 1; i < parts.length; i++) joins.push(index + i);
    index += parts.length;
  }
  return { ...editor, joins };
}
export function editDraft(editor, action) {
  const next = transform({ editor, cues: [] }, [action], { allowEmpty: true });
  return { editor: next.editor, cue: next.cues[0] };
}
export function removeDraftGroups(editor, ids) {
  const { draft, mode, joins } = editor;
  const groups = draftGroups(draftModel(draft, mode).units, joins).filter(
    (_, i) => !ids.has(i),
  );
  return withGroups({ ...editor, draft: serializeDraft(groups, mode) }, groups);
}
