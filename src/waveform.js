// Decode only a bounded window at a time. Each peak covers 12 stereo frames.
export async function projectWaveform(ff, seconds, signal, progress) {
  const rate = 4000;
  const count = Math.ceil(seconds * rate);
  const left = new Float32Array(count);
  const right = new Float32Array(count);
  const chunk = 30;
  for (let start = 0; start < seconds; ) {
    const length = Math.min(chunk, seconds - start);
    signal.throwIfAborted();
    progress(Math.floor((start / seconds) * 100));
    const code = await ff.exec(
      [
        "-v",
        "error",
        "-xerror",
        "-ss",
        String(start),
        "-i",
        "audio",
        "-t",
        String(length),
        "-map",
        "0:a:0",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-f",
        "s16le",
        "wave.pcm",
      ],
      15000,
    );
    if (code) throw Error("工程音频解码失败，位置 " + start + " 秒");
    const bytes = await ff.readFile("wave.pcm");
    await ff.deleteFile("wave.pcm");
    const pcm = new Int16Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 2,
    );
    if (pcm.length / 96000 + 0.05 < length)
      throw Error("工程音频不完整，位置 " + start + " 秒");
    for (let i = 0, k = start * rate; i < pcm.length && k < count; k++) {
      let l = 0,
        r = 0;
      const end = Math.min(i + 24, pcm.length);
      while (i < end) {
        l = Math.max(l, Math.abs(pcm[i++]));
        r = Math.max(r, Math.abs(pcm[i++]));
      }
      left[k] = l / 32768;
      right[k] = r / 32768;
    }
    start += length;
  }
  return { wave: { left, right, rate }, duration: Math.round(seconds * 1000) };
}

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
