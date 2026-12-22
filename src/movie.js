import {
  Output,
  BufferTarget,
  Mp4OutputFormat,
  CanvasSource,
  AudioBufferSource,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";

import template from "../generator/template.html?raw";

// Render the generator's actual DOM and CSS into a self-contained SVG image.
async function createStage(
  width,
  height,
  outputTarget,
  stageWidth,
  stageHeight,
) {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  const loaded = new Promise((resolve) => (frame.onload = resolve));
  frame.srcdoc = template.replace(
    "</head>",
    `<style>html, body, .stage {width:${stageWidth}px;height:${stageHeight}px}
    </style></head>`,
  );
  document.body.append(frame);
  await loaded;
  const doc = frame.contentDocument;
  const stage = doc.getElementById("stage");
  const snapshot = doc.documentElement.cloneNode(true);
  snapshot.querySelector("script").remove();
  const stageTarget = snapshot.querySelector("#stage");
  stageTarget.style.gap = "26px";
  return {
    remove: () => frame.remove(),
    async paint(ctx, items, meta) {
      ctx.fillStyle = "black";
      ctx.fillRect(0, 0, width, height);
      if (!items.length) return;
      stageTarget.replaceChildren();
      let lyrics = [];
      function render(slide) {
        frame.contentWindow.renderSlide(slide);
        const block = stage.firstElementChild?.cloneNode(true);
        if (!block) return;
        block.style.flexShrink = "0";
        block.lang = doc.documentElement.lang;
        stageTarget.append(block);
      }
      function flush() {
        if (lyrics.length) render({ ...meta, type: "lyric", lines: lyrics });
        lyrics = [];
      }
      for (const c of items) {
        if (c.type === "title") {
          flush();
          render({ ...meta, ...c });
        } else
          for (const line of c.lines) {
            lyrics.push({
              ...line,
              sourceVariant:
                line.sourceVariant || c.sourceVariant || meta.sourceVariant,
              fontVariant:
                line.fontVariant || c.fontVariant || meta.fontVariant,
            });
          }
      }
      flush();
      const markup = new XMLSerializer().serializeToString(snapshot);
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        stageWidth +
        '" height="' +
        stageHeight +
        '"><foreignObject width="100%" height="100%">' +
        markup +
        "</foreignObject></svg>";
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      await img.decode();
      ctx.drawImage(img, 0, 0);
    },
  };
}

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
  const video = new CanvasSource(canvas, { codec: "avc", bitrate: 4000000 });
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
  const renderer = await createStage(
    width,
    height,
    target,
    stageWidth,
    stageHeight,
  );
  await output.start();
  try {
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
