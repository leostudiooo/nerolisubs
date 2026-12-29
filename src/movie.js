import {
  Input,
  BlobSource,
  MP4,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Output,
  BufferTarget,
  Mp4OutputFormat,
  VideoSample,
  VideoSampleSource,
  AudioBufferSource,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";

import { fps, movieTimeline, toI420 } from "./movieFrames.js";
import { createStage, layouts } from "./stage";
const colorSpace = {
  primaries: "bt709",
  transfer: "bt709",
  matrix: "bt709",
  fullRange: true,
};

export async function renderMovie(
  file,
  cues,
  meta,
  progress,
  target = "portrait",
) {
  const { width, height } = layouts[target];
  const encoding = { fullCodecString: "avc1.640028", bitrate: 4000000 };
  if (!(await canEncodeVideo("avc", { width, height, ...encoding })))
    throw Error("当前环境无法编码 H.264 High 4.0");
  const input = await movieAudio(file, meta);
  try {
    const track = await input.getPrimaryAudioTrack();
    const config = await track.getDecoderConfig();
    // Use the actual AAC timeline, including edit lists and encoder padding.
    const packets = new EncodedPacketSink(track);
    let duration = 0;
    for await (const packet of packets.packets(undefined, undefined, {
      metadataOnly: true,
    })) {
      duration = Math.max(duration, packet.timestamp + packet.duration);
    }
    const { count, runs } = movieTimeline(cues, duration);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new BufferTarget(),
    });
    const video = new VideoSampleSource({
      codec: "avc",
      ...encoding,
      // Some platform encoders silently substitute another AVC profile.
      onEncodedPacket(_, meta) {
        if (!meta?.decoderConfig) return;
        // WebKit may report a default colour space for explicit I420
        // frames. Write the same colour description into the MP4 colr box.
        meta.decoderConfig.colorSpace = colorSpace;
        const description = meta.decoderConfig.description;
        if (description && new Uint8Array(description)[1] !== 100)
          throw Error("当前编码器未使用 H.264 High，已停止导出");
      },
    });
    const sound = new EncodedAudioPacketSource("aac");
    output.addVideoTrack(video, { frameRate: fps });
    output.addAudioTrack(sound);
    await document.fonts.ready;
    const renderer = await createStage(layouts[target]);
    try {
      await renderer.prepare(cues, meta);
      progress(0);
      await output.start();
      // Keep both tracks advancing concurrently to avoid muxer backpressure.
      async function frames() {
        let percent = 0;
        for (const { first, limit, items } of runs) {
          await renderer.paint(ctx, items, meta);
          const data = toI420(
            ctx.getImageData(0, 0, width, height).data,
            width,
            height,
          );
          const frame = new VideoFrame(data, {
            format: "I420",
            codedWidth: width,
            codedHeight: height,
            timestamp: 0,
            colorSpace,
            transfer: [data.buffer],
          });
          const sample = new VideoSample(frame, { duration: 1 / fps });
          try {
            for (let n = first; n < limit; n++) {
              sample.setTimestamp(n / fps);
              await video.add(sample);
              const next = Math.floor((n * 100) / count);
              if (next !== percent) {
                percent = next;
                progress(percent);
              }
            }
          } finally {
            sample.close();
          }
        }
        video.close();
      }
      async function audioFrames() {
        for await (const packet of packets.packets()) {
          await sound.add(packet, { decoderConfig: config });
        }
        sound.close();
      }
      await Promise.all([frames(), audioFrames()]);
      await output.finalize();
      return new Blob([output.target.buffer], { type: "video/mp4" });
    } catch (error) {
      await output.cancel().catch(() => {});
      throw error;
    } finally {
      renderer.remove();
    }
  } finally {
    input.dispose();
  }
}

async function movieAudio(file, meta) {
  const open = (blob) =>
    new Input({ source: new BlobSource(blob), formats: [MP4] });
  const input = open(file);
  const track = await input.getPrimaryAudioTrack().catch(() => null);
  const config = await track?.getDecoderConfig();
  if (
    config?.codec === "mp4a.40.2" &&
    config.sampleRate === 48000 &&
    config.numberOfChannels === 2 &&
    (meta.quality?.encodedAAC === true || meta.quality?.fixed === true)
  )
    return input;
  input.dispose();
  if (
    !(await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000 }))
  )
    throw Error("当前环境无法编码 AAC");
  let buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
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
  const output = new Output({
    format: new Mp4OutputFormat(),
    target: new BufferTarget(),
  });
  const sound = new AudioBufferSource({ codec: "aac", bitrate: 256000 });
  output.addAudioTrack(sound);
  await output.start();
  try {
    await sound.add(buffer);
    await output.finalize();
    return open(new Blob([output.target.buffer], { type: "audio/mp4" }));
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
}
