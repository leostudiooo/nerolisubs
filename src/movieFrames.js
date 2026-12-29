export const fps = 30;

// Use whole frames ending at or before the audio end. Round each cue edge
// once on the global grid so adjacent cues share exactly the same boundary.
export function movieTimeline(cues, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw Error("无法确定音频时长");
  const count = Math.max(1, Math.floor(seconds * fps + 1e-8));
  const frame = (ms) => Math.round((ms * fps) / 1000);
  const spans = cues.map((cue) => ({
    cue,
    start: frame(cue.start),
    end: frame(cue.end),
  }));
  const edges = new Set([0, count]);
  for (const { start, end } of spans) {
    if (start > 0 && start < count) edges.add(start);
    if (end > 0 && end < count) edges.add(end);
  }
  const times = [...edges].sort((a, b) => a - b);
  return {
    count,
    runs: times.slice(0, -1).map((first, i) => ({
      first,
      limit: times[i + 1],
      items: spans
        .filter((s) => s.start <= first && first < s.end)
        .map((s) => s.cue),
    })),
  };
}

// Opaque sRGB canvas to full-range BT.709 I420. Average chroma over
// each 2x2 block. Convert once per slide, including coloured backgrounds.
export function toI420(rgba, width, height) {
  const size = width * height;
  const out = new Uint8ClampedArray(size * 1.5);
  let u = size,
    v = size + size / 4;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      let r = 0,
        g = 0,
        b = 0;
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const p = (y + j) * width + x + i;
          const red = rgba[4 * p],
            green = rgba[4 * p + 1],
            blue = rgba[4 * p + 2];
          r += red;
          g += green;
          b += blue;
          out[p] = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        }
      }
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      out[u++] = 128 + (b - luma) / (8 * 0.9278);
      out[v++] = 128 + (r - luma) / (8 * 0.7874);
    }
  }
  return out;
}
