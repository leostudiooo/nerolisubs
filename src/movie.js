import {
  Output,
  BufferTarget,
  Mp4OutputFormat,
  CanvasSource,
  AudioBufferSource,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";

import { createStage } from "./stage";
export async function renderMovie(
  file,
  cues,
  meta,
  progress,
  target = "portrait",
) {
  const [width, height] =
    target === "landscape" || target === "led" ? [1920, 1080] : [1080, 1920];
  const [stageWidth, stageHeight] =
    target === "led" ? [3200, 1520] : [width, height];
  const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
    await file.arrayBuffer(),
  );
  const channels = buffer.numberOfChannels;
  if (
    !(await canEncodeVideo("avc", { width, height })) ||
    !(await canEncodeAudio("aac", {
      numberOfChannels: channels,
      sampleRate: 48000,
    }))
  )
    throw new Error(
      "当前环境无法编码 H.264 / AAC，请使用支持这两种编码的 Chrome。",
    );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  const output = new Output({
    format: new Mp4OutputFormat(),
    target: new BufferTarget(),
  });
  const bitrate = 4000000;
  const hardwareAcceleration = (await canEncodeVideo("avc", {
    width,
    height,
    bitrate,
    hardwareAcceleration: "prefer-hardware",
  }).catch(() => false))
    ? "prefer-hardware"
    : "no-preference";
  const video = new CanvasSource(canvas, {
    codec: "avc",
    bitrate,
    hardwareAcceleration,
  });
  const sound = new AudioBufferSource({ codec: "aac", bitrate: 192000 });
  output.addVideoTrack(video);
  output.addAudioTrack(sound);
  const end = buffer.duration * 1000;
  const times = [
    ...new Set([
      0,
      end,
      ...cues.flatMap((c) => [c.start, c.end]).filter((t) => t > 0 && t < end),
    ]),
  ].sort((a, b) => a - b);
  await document.fonts.ready;
  const renderer = await createStage(width, height, stageWidth, stageHeight);
  try {
    await renderer.prepare(cues, meta);
    progress(0);
    await output.start();
    // Keep both tracks advancing concurrently to avoid muxer backpressure.
    async function frames() {
      for (let i = 0; i < times.length - 1; i++) {
        const t = times[i];
        await renderer.paint(
          ctx,
          cues.filter((c) => c.start <= t && t < c.end),
          meta,
        );
        for (let at = t; at < times[i + 1]; at += 1000) {
          await video.add(at / 1000, Math.min(1000, times[i + 1] - at) / 1000);
          progress(Math.floor((at / end) * 100));
        }
      }
      video.close();
    }
    await Promise.all([frames(), sound.add(buffer).then(() => sound.close())]);
    await output.finalize();
    return new Blob([output.target.buffer], { type: "video/mp4" });
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    renderer.remove();
  }
}
