import { pairs, manuscript } from "../formats.js";
export function draftGroups(units, joins) {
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
export function editDraft(editor, action) {
  const { op, first, last = first, index = 0, start, end } = action;
  if (op === "draft")
    return { editor: { ...editor, draft: action.text, joins: [] } };
  const { draft = "", mode = "auto", joins = [] } = editor;
  const groups = draftGroups(manuscript(draft, mode), joins);
  if (op === "timeDraft") {
    const g = groups[index];
    if (!g) throw Error("文稿序号越界");
    if (end - start < 50) throw Error("字幕至少需要 50 毫秒");
    const count = g.parts.length;
    return {
      editor: {
        ...editor,
        draft: groups
          .filter((x) => x !== g)
          .flatMap((x) => x.parts)
          .join("\n"),
        joins: joins.flatMap((j) =>
          j < g.first ? [j] : j >= g.first + count ? [j - count] : [],
        ),
      },
      cue: { type: "lyric", start, end, lines: draftLines(g, mode) },
    };
  }
  if (
    !groups[first] ||
    !groups[last] ||
    last < first ||
    (op === "joinDraft" && last === first)
  )
    throw Error("请选择相邻的多行");
  const endIndex = groups[last].first + groups[last].parts.length;
  const changed =
    op === "splitDraft"
      ? joins.filter((j) => j <= groups[first].first || j >= endIndex)
      : [...joins, ...groups.slice(first + 1, last + 1).map((g) => g.first)];
  return { editor: { ...editor, joins: changed } };
}
