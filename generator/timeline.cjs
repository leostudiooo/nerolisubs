// Legacy slides run until the next boundary. Explicit intervals are half-open.
module.exports = function timeline(input, duration) {
  const cues = [...input].sort((a, b) => a.start - b.start);
  const times = new Set([0]);
  cues.forEach((cue, i) => {
    const end = cue.end ?? cues[i + 1]?.start ?? duration;
    if (
      !Number.isFinite(cue.start) ||
      !Number.isFinite(end) ||
      cue.start < 0 ||
      cue.start >= duration ||
      end <= cue.start ||
      end > duration + 0.001
    )
      throw Error("无效时间范围 " + (cue.id ?? i + 1));
    cues[i] = { ...cue, end: Math.min(end, duration) };
    times.add(cue.start);
    if (end < duration - 0.0005) times.add(end);
  });
  return [...times]
    .sort((a, b) => a - b)
    .map((start, i) => {
      const active = cues.filter(
        (c) => c.type !== "blank" && c.start <= start && c.end > start,
      );
      if (!active.length) return { start, type: "blank", id: "gap_" + i };
      if (active.length > 1 && active.some((c) => c.type !== "lyric"))
        throw Error("标题与字幕重叠 " + start + "s");
      const slide = {
        ...active[0],
        start,
        id: String(active[0].id || "cue_" + i),
      };
      if (active.length > 1)
        slide.lines = active.flatMap((c) =>
          c.lines.map((line) => ({
            sourceVariant: c.sourceVariant ?? "auto",
            fontVariant: c.fontVariant,
            ...line,
          })),
        );
      return slide;
    });
};
