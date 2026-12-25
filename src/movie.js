import {
  Input,
  BlobSource,
  MP4,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Output,
  BufferTarget,
  Mp4OutputFormat,
  CanvasSource,
  AudioBufferSource,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";

import { createStage, layouts } from "./stage";
export async function renderMovie(
  file,
  cues,
  meta,
  progress,
  target = "portrait",
) {
  const { width, height } = layouts[target];
  // Keep the encoded samples and edit-list timestamps of the working M4A.
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  const config = await track?.getDecoderConfig();
  const reuse =
    config?.codec === "mp4a.40.2" &&
    config.sampleRate === 48000 &&
    config.numberOfChannels === 2 &&
    (meta.quality?.encodedAAC === true || meta.quality?.fixed === true);
  // Packet timestamps include the edit list. Avoid decoding the entire AAC
  // track into PCM just to determine the final frame's end time.
  let buffer;
  let duration = reuse ? await track.computeDuration().catch(() => 0) : 0;
  if (!Number.isFinite(duration) || duration <= 0) {
    buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
      await file.arrayBuffer(),
    );
    if (buffer.numberOfChannels !== 2) {
      const mix = new OfflineAudioContext(2, buffer.length, 48000);
      const source = mix.createBufferSource();
      source.buffer = buffer;
      source.connect(mix.destination);
      source.start();
      buffer = await mix.startRendering();
    }
    duration = buffer.duration;
  }
  const channels = 2;
  if (
    !(await canEncodeVideo("avc", { width, height })) ||
    (!reuse &&
      !(await canEncodeAudio("aac", {
        numberOfChannels: channels,
        sampleRate: 48000,
      })))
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
  const sound = reuse
    ? new EncodedAudioPacketSource("aac")
    : new AudioBufferSource({ codec: "aac", bitrate: 256000 });
  output.addVideoTrack(video);
  output.addAudioTrack(sound);
  const end = duration * 1000;
  const times = [
    ...new Set([
      0,
      end,
      ...cues.flatMap((c) => [c.start, c.end]).filter((t) => t > 0 && t < end),
    ]),
  ].sort((a, b) => a - b);
  await document.fonts.ready;
  const renderer = await createStage(layouts[target]);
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
    async function audioFrames() {
      if (reuse) {
        const packets = new EncodedPacketSink(track);
        for await (const packet of packets.packets()) {
          await sound.add(packet, { decoderConfig: config });
        }
      } else await sound.add(buffer);
      sound.close();
    }
    await Promise.all([frames(), audioFrames()]);
    await output.finalize();
    return new Blob([output.target.buffer], { type: "video/mp4" });
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    input.dispose();
    renderer.remove();
  }
}
