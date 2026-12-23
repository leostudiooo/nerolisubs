import { backgroundCache } from "./background";
import { fontCSS } from "./fonts";
import template from "../generator/template.html?raw";
function renderBlocks(frame, stageTarget, items, meta) {
  const doc = frame.contentDocument,
    stage = doc.getElementById("stage");
  const blocks = [];

  let lyrics = [];
  function render(slide) {
    frame.contentWindow.renderSlide(slide);
    const block = stage.firstElementChild?.cloneNode(true);
    if (!block) return;
    block.style.flexShrink = "0";
    block.lang = doc.documentElement.lang;
    blocks.push(block);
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
      for (const line of c.lines || []) {
        lyrics.push({
          ...line,
          sourceVariant:
            line.sourceVariant || c.sourceVariant || meta.sourceVariant,
          fontVariant: line.fontVariant || c.fontVariant || meta.fontVariant,
        });
      }
  }
  flush();

  stageTarget.replaceChildren(...blocks);
  stageTarget.style.gap = "26px";
}

// Keep wrapping, line height, and positioning in the original slide template.
// A separate SVG image may report decode() before embedded fonts are ready.
function paintLineBoxes(ctx, el) {
  const doc = el.ownerDocument,
    style = doc.defaultView.getComputedStyle(el);
  const range = doc.createRange(),
    node = el.firstChild;
  if (!node) return;
  ctx.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
  ctx.fillStyle = style.color;
  ctx.letterSpacing = style.letterSpacing;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText(el.textContent);
  const baseline =
    (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
  let run;
  function flush() {
    if (run)
      ctx.fillText(
        node.data.slice(run.start, run.end).trim(),
        (run.left + run.right) / 2,
        run.y + baseline,
      );
    run = null;
  }
  let i = 0;
  for (const char of node.data) {
    const start = i;
    i += char.length;
    if (char === "\n") {
      flush();
      continue;
    }
    range.setStart(node, start);
    range.setEnd(node, i);
    const rect = range.getBoundingClientRect();
    if (!rect.width) continue;
    const y = rect.top + rect.height / 2;
    if (run && Math.abs(y - run.y) > parseFloat(style.fontSize) / 2) flush();
    if (!run) run = { start, y, left: rect.left, right: rect.right };
    run.left = Math.min(run.left, rect.left);
    run.right = Math.max(run.right, rect.right);
    run.end = i;
  }
  flush();
}
export { default as layouts } from "./layouts.json";
export async function createStage(
  { width, height, stageWidth = width, stageHeight = height },
  host,
) {
  const frame = document.createElement("iframe");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:" +
    stageWidth +
    "px;height:" +
    stageHeight +
    "px;border:none;pointer-events:none";
  frame.setAttribute("aria-hidden", "true");
  const loaded = new Promise((resolve) => (frame.onload = resolve));
  frame.srcdoc = template.replace(
    "</head>",
    `<style>html, body, .stage {width:${stageWidth}px;height:${stageHeight}px}
    </style></head>`,
  );
  (host || document.body).append(frame);
  await loaded;
  const doc = frame.contentDocument;
  const stage = doc.getElementById("stage");
  const style = doc.createElement("style");
  style.id = "fonts";
  doc.head.append(style);
  const surface = doc.createElement("canvas");
  surface.width = stageWidth;
  surface.height = stageHeight;
  const backdrop = backgroundCache(stageWidth, stageHeight);
  const landscape = stageWidth > stageHeight;
  if (landscape) {
    stage.style.justifyContent = "flex-start";
    stage.style.paddingTop = stageHeight * 0.08 + "px";
  }
  const brush = surface.getContext("2d");
  return {
    frame,
    async preview(ctx, items, meta, current, warn) {
      renderBlocks(frame, stage, items, meta);
      const update = fontCSS(stage);
      await draw(ctx, current, meta, warn);
      const css = await update;
      if (!current() || style.textContent === css) return;
      style.textContent = css;
      await draw(ctx, current, meta, warn);
    },
    async prepare(items, meta) {
      const target = doc.createElement("div");
      renderBlocks(frame, target, items, meta);
      style.textContent = await fontCSS(target);
      await Promise.all(
        [...doc.fonts]
          .filter((f) => !["GalaSerif"].includes(f.family.replaceAll('"', "")))
          .map((f) => f.load()),
      );
    },
    remove: () => frame.remove(),
    async paint(ctx, items, meta) {
      renderBlocks(frame, stage, items, meta);
      let overflow = false;
      await draw(ctx, undefined, meta, (value) => (overflow = value));
      return overflow;
    },
  };
  async function draw(ctx, current = () => true, meta, warn) {
    stage.getBoundingClientRect();
    await doc.fonts.ready;
    if (!current()) return;
    const background = await backdrop(meta.background);
    if (!current()) return;
    warn?.(
      landscape &&
        (stage.lastElementChild?.getBoundingClientRect().bottom ?? 0) >
          stageHeight / 2,
    );
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, width, height);
    brush.clearRect(0, 0, stageWidth, stageHeight);
    if (background) brush.drawImage(background, 0, 0);
    for (const el of stage.querySelectorAll(
      ".lyric-en,.lyric-zh,.title-slide > div",
    ))
      paintLineBoxes(brush, el);
    ctx.drawImage(surface, 0, 0, width, height);
  }
}
