import { body } from "../formats.js";
import { validateAction, timelineOperations } from "./commands.js";
function splitCue(c) {
  const { members, lines, id, ...rest } = c;
  if (
    !Array.isArray(members) ||
    members.reduce((n, m) => n + m.count, 0) !== lines.length
  )
    return lines.map((line, i) => ({
      ...rest,
      ...(i === 0 ? { id } : {}),
      lines: [line],
    }));
  let pos = 0;
  return members.map(({ count, from, to, ...original }) => {
    const start = c.start + Math.round(from * (c.end - c.start));
    return {
      ...original,
      start: Math.min(start, c.end - 1),
      end: Math.max(
        Math.min(start + 1, c.end),
        c.start + Math.round(to * (c.end - c.start)),
      ),
      lines: lines.slice(pos, (pos += count)),
    };
  });
}

export function timelineEdit(cues, { op, first, last = first, ms }) {
  if (op === "shift") {
    if (!Number.isSafeInteger(ms) || cues.some((c) => c.start + ms < 0))
      throw Error("无效时间偏移");
    return {
      cues: cues.map((c) => ({ ...c, start: c.start + ms, end: c.end + ms })),
    };
  }
  if (
    !["group", "split"].includes(op) ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    last >= cues.length ||
    first > last ||
    (op === "group" && first === last)
  )
    throw Error("请选择连续歌词");
  const list = cues.slice(first, last + 1);
  if (list.some((c) => c.type !== "lyric")) throw Error("只能对普通字幕分组");
  const split = op === "split";
  let replacements;
  if (split)
    replacements = list.flatMap((c) =>
      c.members || c.lines.length > 1 ? splitCue(c) : { ...c },
    );
  else {
    const start = list[0].start,
      end = Math.max(...list.map((c) => c.end));
    const parts = list.flatMap((c) => (c.members ? splitCue(c) : [c]));
    const members = parts.map(
      ({ lines, start: a, end: b, openEnd, lrcUntil, ...info }) => ({
        ...info,
        count: lines.length,
        from: (a - start) / (end - start),
        to: (b - start) / (end - start),
      }),
    );
    replacements = [
      {
        type: "lyric",
        start,
        end,
        lines: parts.flatMap((c) => c.lines),
        members,
      },
    ];
  }

  return {
    cues: [
      ...cues.slice(0, first),
      ...replacements,
      ...cues.slice(last + 1),
    ].sort((a, b) => a.start - b.start),
    replacements,
  };
}
// Transport-independent commands. All offsets are milliseconds; indices are zero-based.
export function applyEdits(input, batch) {
  if (!Array.isArray(batch) || !batch.length) throw Error("请提供非空操作数组");
  let cues = input.slice(),
    replacements = [];
  for (const [i, action] of batch.entries()) {
    try {
      validateAction(action, timelineOperations);
      const { op, index, start, end, cue } = action;
      if (["group", "split", "shift"].includes(op)) {
        const result = timelineEdit(cues, action);
        cues = result.cues;
        replacements = result.replacements || [];
        continue;
      }
      if (op !== "insert" && !cues[index]) throw Error("字幕序号越界");
      if (op === "remove") {
        cues.splice(index, 1);
        replacements = [];
        continue;
      }
      const next =
        op === "retime" ? { ...cues[index], start, end, openEnd: false } : cue;
      if (op === "retime") delete next.lrcUntil;
      if (
        !next ||
        !["title", "blank", "lyric"].includes(next.type) ||
        !Number.isSafeInteger(next.start) ||
        !Number.isSafeInteger(next.end) ||
        next.start < 0 ||
        next.end <= next.start
      )
        throw Error("无效字幕或时间");
      if (
        next.type === "lyric" &&
        (!Array.isArray(next.lines) ||
          !next.lines.length ||
          next.lines.some((line) => !line || typeof line !== "object"))
      )
        throw Error("缺少歌词");
      if (
        conflicts(
          cues,
          next.type,
          next.start,
          next.end,
          op === "insert" ? undefined : cues[index],
        )
      )
        throw Error("标题页和空白页不能与其他内容重叠");
      if (op === "insert") cues.push(next);
      else cues[index] = next;
      replacements = [next];
      cues.sort((a, b) => a.start - b.start);
    } catch (error) {
      throw Error("操作 " + (i + 1) + "：" + error.message);
    }
  }
  return { cues, replacements };
}

export function conflicts(cues, type, start, end, except) {
  return cues.some(
    (c) =>
      c !== except &&
      (type !== "lyric" || c.type !== "lyric") &&
      start < c.end &&
      end > c.start,
  );
}

export function checkTimeline(cues, duration = 0, allowEmpty = false) {
  let end = 0,
    reserved = 0,
    overlaps = 0;
  for (const [i, c] of cues.entries()) {
    if (
      !Number.isSafeInteger(c.start) ||
      !Number.isSafeInteger(c.end) ||
      c.start < 0 ||
      c.end <= c.start ||
      (duration && c.end > duration) ||
      c.start < reserved ||
      (c.type !== "lyric" && c.start < end) ||
      (!allowEmpty && c.type !== "blank" && !body(c).trim())
    )
      throw Error("第 " + (i + 1) + " 条为空、越界或标题重叠");
    if (c.start < end) overlaps++;
    if (c.type !== "lyric") reserved = c.end;
    end = Math.max(end, c.end);
  }
  return { count: cues.length, overlaps, end: end / 1000 };
}

export function cap(cues, total, limit) {
  limit = Math.min(60, Math.max(0.1, Number(limit) || 5));
  for (const c of cues) {
    if (c.openEnd && total > c.start) c.end = total;
    if ("lrcUntil" in c)
      c.end = Math.min(
        c.lrcUntil ?? Infinity,
        c.start + Math.round(limit * 1000),
        total > c.start ? total : Infinity,
      );
  }
  return limit;
}

// A live J/K take owns its cut points. A fully covered lyric stays editable.
export function punchBoundaries(cues, start, end) {
  return cues
    .map((cue) => {
      if (
        cue.type !== "lyric" ||
        cue.end <= start ||
        cue.start >= end ||
        (cue.start >= start && cue.end <= end)
      )
        return cue;
      const { lrcUntil, ...fixed } = cue;
      return cue.start < start
        ? { ...fixed, end: start, openEnd: false }
        : { ...fixed, start: end, openEnd: false };
    })
    .sort((a, b) => a.start - b.start);
}

// Intersect each selected clip's travel with the fixed clips on either side.
// Existing overlaps may shrink, but must never force a jump on pointerdown.
export function moveBounds(cues, ids, duration) {
  let min = -Infinity,
    max = Infinity,
    fixedEnd = 0,
    movingEnd = 0;
  cues.forEach(({ start, end }, i) => {
    if (ids.has(i)) {
      min = Math.max(min, fixedEnd - start);
      max = Math.min(max, duration - end);
      movingEnd = Math.max(movingEnd, end);
    } else {
      if (movingEnd) max = Math.min(max, start - movingEnd);
      fixedEnd = Math.max(fixedEnd, end);
    }
  });
  return { min: Math.min(0, min), max: Math.max(0, max) };
}

export function moveSelection(cues, ids, delta, duration) {
  const { min, max } = moveBounds(cues, ids, duration);
  if (!Number.isSafeInteger(delta) || !delta || delta < min || delta > max)
    return cues;
  return cues.map((cue, i) => {
    if (!ids.has(i)) return cue;
    const { lrcUntil, ...rest } = cue;
    return {
      ...rest,
      start: cue.start + delta,
      end: cue.end + delta,
      openEnd: false,
    };
  });
}
