// Store absolute peaks separately so a transient in one channel stays on its side.
export function waveform(channels, sampleRate) {
  const block = Math.max(1, Math.floor(sampleRate / 4000));
  const count = Math.ceil(channels[0].length / block);
  const left = new Float32Array(count);
  const right = channels.length === 1 ? left : new Float32Array(count);
  channels.forEach((channel, k) => {
    const peaks = k % 2 ? right : left;
    for (let i = 0; i < count; i++) {
      let peak = peaks[i];
      const end = Math.min(channel.length, (i + 1) * block);
      for (let j = i * block; j < end; j++)
        peak = Math.max(peak, Math.abs(channel[j]));
      peaks[i] = peak;
    }
  });
  return { left, right, rate: sampleRate / block };
}

export function drawWaveform(ctx, wave, offset, zoom, density) {
  const { right, left, rate } = wave;
  const { width, height } = ctx.canvas;
  const mid = height / 2;
  const start = (offset * rate) / zoom;
  const step = rate / (zoom * density);
  for (let x = 0; x < width; x++) {
    const first = Math.floor(start + x * step);
    if (first >= right.length) break;
    const end = Math.min(
      right.length,
      Math.max(first + 1, Math.floor(start + (x + 1) * step)),
    );
    let bottom = 0,
      max = 0;
    for (let i = first; i < end; i++) {
      bottom = Math.max(bottom, right[i]);
      max = Math.max(max, left[i]);
    }
    if (!bottom && !max) continue;
    const top = Math.floor(mid - max * mid);
    ctx.fillRect(x, top, 1, Math.ceil(mid + bottom * mid) - top);
  }
}
