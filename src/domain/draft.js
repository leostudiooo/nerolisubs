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
  const { op, first, last = first, index = 0, start, end } = action;
  if (op === "draft")
    return { editor: { ...editor, draft: action.text, joins: [] } };
  const { draft = "", mode = "auto", joins = [] } = editor;
  const { units } = draftModel(draft, mode);
  const groups = draftGroups(units, joins);
  if (op === "timeDraft") {
    const g = groups[index];
    if (!g) throw Error("文稿序号越界");
    if (end - start < 50) throw Error("字幕至少需要 50 毫秒");
    const remaining = groups.filter((x) => x !== g);
    return {
      editor: withGroups(
        { ...editor, draft: serializeDraft(remaining, mode) },
        remaining,
      ),
      cue: { type: "lyric", start, end, lines: draftLines(g, mode) },
    };
  }
  if (
    !["joinDraft", "splitDraft"].includes(op) ||
    !groups[first] ||
    first < 0 ||
    last < first ||
    last >= units.length
  )
    throw Error("请选择相邻的多行");
  let next;
  if (op === "splitDraft") {
    if (!groups[last]) throw Error("请选择相邻的多行");
    next = groups.flatMap((g, i) =>
      i >= first && i <= last
        ? g.parts.map((part, partIndex) => ({
            first: g.first + partIndex,
            parts: [part],
          }))
        : [g],
    );
  } else {
    // A redundant join (range already inside one group) is a safe no-op.
    const to = Math.min(last, groups.length - 1);
    if (to === first && last < groups.length) return { editor };
    if (to < first) throw Error("请选择相邻的多行");
    next = [
      ...groups.slice(0, first),
      {
        first: groups[first].first,
        parts: groups.slice(first, to + 1).flatMap((g) => g.parts),
      },
      ...groups.slice(to + 1),
    ];
  }
  return { editor: withGroups(editor, next) };
}

export function removeDraftGroups(editor, ids) {
  const { draft, mode, joins } = editor;
  const groups = draftGroups(draftModel(draft, mode).units, joins).filter(
    (_, i) => !ids.has(i),
  );
  return withGroups({ ...editor, draft: serializeDraft(groups, mode) }, groups);
}
