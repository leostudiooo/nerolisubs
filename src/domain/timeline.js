import { transform } from "./transform.js";
export function applyEdits(input, batch) {
  const { cues } = transform({ cues: input }, batch, { allowEmpty: true });
  const replacements = [];
  // The selection follows the new cues even if a split interleaves other lyrics.
  const edit = batch.length === 1 && batch[0];
  if (edit && ["group", "split"].includes(edit.op)) {
    const { first, last = first } = edit;
    // Sorting is stable. Equal-time untouched cues follow the replacements.
    let j = input.length - 1;
    for (let i = cues.length - 1; i >= first; i--) {
      if (j > last && cues[i].start === input[j].start) j--;
      else replacements.push(cues[i]);
    }
    replacements.reverse();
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
  return transform({ cues }, null, { duration, allowEmpty });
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
