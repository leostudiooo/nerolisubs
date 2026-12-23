<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { drawWaveform } from "./waveform";
import { body, stamp } from "./formats";
const p = defineProps([
  "cues",
  "duration",
  "peaks",
  "now",
  "zoom",
  "selected",
  "editing",
  "pending",
  "running",
]);
const emit = defineEmits([
  "select",
  "seek",
  "create",
  "resize",
  "dropLine",
  "edit",
  "zoom",
]);
const box = ref(),
  canvas = ref(),
  offset = ref(0),
  width = ref(900),
  drag = ref(),
  editorStyle = ref({});
const scale = computed(() => p.zoom / 1000);
const px = (t) => t * scale.value;
const size = computed(() => Math.max(width.value, px(p.duration)));
const style = (c) => ({
  left: px(c.start) + "px",
  width: Math.max(3, px(c.end - c.start)) + "px",
});
const tickStep = computed(() =>
  [50, 100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000].find(
    (t) => px(t) >= 72,
  ),
);
const ticks = computed(() => {
  const step = tickStep.value;
  const result = [];
  for (
    let t = Math.floor(offset.value / px(step)) * step;
    px(t) < offset.value + width.value;
    t += step
  )
    result.push(t);
  return result;
});
function draw() {
  const el = canvas.value;
  if (!el) return;
  const w = width.value,
    h = el.clientHeight,
    d = devicePixelRatio;
  el.width = w * d;
  el.height = h * d;
  const ctx = el.getContext("2d");
  ctx.fillStyle = "#66cfbc";
  if (p.peaks) drawWaveform(ctx, p.peaks, offset.value, p.zoom, d);
}
const ZOOM_MIN = 16,
  ZOOM_MAX = 1600;
let zoomAnchor = null,
  gestureStartZoom = 0;
function clampZoom(value) {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(value)));
}
function zoomAt(next, { time, clientX } = {}) {
  if (!box.value) return;
  next = clampZoom(next);
  const rect = box.value.getBoundingClientRect();
  const x =
    clientX != null
      ? Math.max(0, Math.min(width.value, clientX - rect.left))
      : time != null
        ? Math.max(0, Math.min(width.value, px(time) - offset.value))
        : width.value / 2;
  const anchor = { time: (box.value.scrollLeft + x) / scale.value, x };
  if (next === p.zoom) return;
  zoomAnchor = anchor;
  emit("zoom", next);
}
function zoomBy(factor, time, clientX) {
  zoomAt(p.zoom * factor, { time, clientX });
}
function setZoom(value, time) {
  zoomAt(value, { time });
}
function wheel(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
    zoomBy(Math.exp(-e.deltaY * unit * 0.0025), null, e.clientX);
    return;
  }
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    e.preventDefault();
    box.value.scrollLeft += e.deltaY;
  }
}
function gestureStart(e) {
  e.preventDefault();
  gestureStartZoom = p.zoom;
}
function gestureChange(e) {
  e.preventDefault();
  if (!gestureStartZoom) return;
  zoomAt(gestureStartZoom * e.scale, { clientX: e.clientX });
}
function gestureEnd(e) {
  e.preventDefault();
  gestureStartZoom = 0;
}
function placeEditor() {
  if (!p.editing || !box.value) {
    editorStyle.value = {};
    return;
  }
  const track = box.value;
  const index = p.cues.indexOf(p.editing);
  const clip = track.querySelectorAll(".lane .clip:not(.ghost)")[index];
  const trackRect = track.getBoundingClientRect();
  const r = clip?.getBoundingClientRect();
  const widthPx = Math.max(250, Math.min(360, trackRect.width - 16));
  let left = r ? r.left + r.width / 2 - widthPx / 2 : trackRect.left + 8;
  left = Math.max(trackRect.left + 8, Math.min(trackRect.right - widthPx - 8, left));
  left = Math.max(8, Math.min(innerWidth - widthPx - 8, left));
  const next = { left: left + "px", width: widthPx + "px" };
  const above = r ? r.top - trackRect.top - 10 : 0;
  if (r && above >= 150) {
    next.bottom = innerHeight - r.top + 10 + "px";
    next.maxHeight = Math.min(above, Math.max(120, innerHeight - 16)) + "px";
  } else {
    next.top = trackRect.top + 8 + "px";
    next.maxHeight = Math.max(90, trackRect.height - 16) + "px";
  }
  editorStyle.value = next;
}
let observer;
onMounted(() => {
  observer = new ResizeObserver(() => {
    width.value = box.value.clientWidth;
    draw();
    placeEditor();
  });
  observer.observe(box.value);
  box.value.addEventListener("gesturestart", gestureStart, { passive: false });
  box.value.addEventListener("gesturechange", gestureChange, { passive: false });
  box.value.addEventListener("gestureend", gestureEnd, { passive: false });
});
onUnmounted(() => {
  observer.disconnect();
  box.value?.removeEventListener("gesturestart", gestureStart);
  box.value?.removeEventListener("gesturechange", gestureChange);
  box.value?.removeEventListener("gestureend", gestureEnd);
});
watch([offset, () => p.peaks, scale, () => p.duration], draw, {
  flush: "post",
});
function reveal(t) {
  const x = px(t);
  if (x < offset.value || x > offset.value + width.value - 15)
    box.value.scrollLeft = x - width.value * 0.2;
}
defineExpose({ reveal, zoomBy, setZoom });
watch(
  () => p.now,
  (t) => {
    if (p.running) reveal(t);
  },
);
watch(
  () => p.zoom,
  (next, prev) => {
    if (!box.value) return;
    const anchor = zoomAnchor || {
      time: (box.value.scrollLeft + width.value / 2) / (prev / 1000),
      x: width.value / 2,
    };
    zoomAnchor = null;
    nextTick(() => {
      if (!box.value) return;
      box.value.scrollLeft = anchor.time * (next / 1000) - anchor.x;
      offset.value = box.value.scrollLeft;
      draw();
      placeEditor();
    });
  },
  { flush: "post" },
);
watch(
  () => p.editing,
  (cue) => {
    if (!cue) {
      editorStyle.value = {};
      return;
    }
    placeEditor();
    nextTick(placeEditor);
  },
  { flush: "sync" },
);
watch(
  [() => p.cues, () => p.zoom, offset, width],
  () => nextTick(placeEditor),
  { deep: true },
);
function at(e) {
  return Math.round(
    Math.min(
      p.duration,
      Math.max(
        0,
        (e.clientX -
          box.value.getBoundingClientRect().left +
          box.value.scrollLeft) /
          scale.value,
      ),
    ),
  );
}
function snapMs() {
  return 8 / scale.value;
}
function nearestBoundary(time, except) {
  let best = time,
    distance = snapMs();
  for (const c of p.cues) {
    if (c === except) continue;
    for (const edge of [c.start, c.end]) {
      const d = Math.abs(edge - time);
      if (d <= distance) {
        distance = d;
        best = edge;
      }
    }
  }
  return best;
}
function down(e, c, op = "draw") {
  if (e.button !== 0 || p.pending) return;
  document.activeElement.blur();
  let t = at(e);
  if (c) emit("select", c);
  let prevEnd = 0,
    nextStart = p.duration;
  if (c) {
    const i = p.cues.indexOf(c);
    if (i > 0) prevEnd = p.cues[i - 1].end;
    if (i >= 0 && i < p.cues.length - 1) nextStart = p.cues[i + 1].start;
  }
  if (op === "draw") t = nearestBoundary(t);
  drag.value = {
    c,
    op,
    t,
    start: c?.start ?? t,
    end: c?.end ?? t,
    x: e.clientX,
    prevEnd,
    nextStart,
  };
  e.currentTarget.setPointerCapture?.(e.pointerId);
}
function move(e) {
  const d = drag.value;
  if (!d) return;
  let t = at(e);
  if (d.op === "seek") emit("seek", t);
  if (d.op === "draw") {
    t = nearestBoundary(t);
    d.start = Math.min(d.t, t);
    d.end = Math.max(d.t, t);
  }
  if (d.op === "start") {
    t = nearestBoundary(t, d.c);
    d.start = Math.min(Math.max(t, d.prevEnd), d.end - 50);
  }
  if (d.op === "end") {
    t = nearestBoundary(t, d.c);
    d.end = Math.max(Math.min(t, d.nextStart), d.start + 50);
  }
  if (d.op === "move") {
    const len = d.c.end - d.c.start;
    const lo = Math.max(0, d.prevEnd);
    let hi = Math.min(p.duration - len, d.nextStart - len);
    if (hi < lo) hi = lo;
    let start = Math.max(lo, Math.min(hi, d.c.start + t - d.t));
    const snap = snapMs();
    if (Math.abs(start - lo) <= snap) start = lo;
    else if (Math.abs(start + len - d.nextStart) <= snap)
      start = Math.min(hi, Math.max(lo, d.nextStart - len));
    d.start = start;
    d.end = start + len;
  }
}
function up(e) {
  const d = drag.value;
  if (!d) return;
  drag.value = null;
  if (d.op === "seek") return emit("seek", at(e));
  if (Math.abs(e.clientX - d.x) < 3) {
    if (d.c && d.op === "move") emit("edit", d.c);
    return emit("seek", at(e));
  }
  if (d.c && d.op === "move" && d.start === d.c.start && d.end === d.c.end)
    return emit("seek", at(e));
  if (d.end - d.start >= 50) {
    if (d.c) emit("resize", d.c, d.start, d.end);
    else emit("create", d.start, d.end);
  }
}
function onScroll() {
  offset.value = box.value.scrollLeft;
  placeEditor();
}
</script>
<template>
  <div
    class="track"
    ref="box"
    @scroll="onScroll"
    @wheel="wheel"
    @dragover.prevent
    @drop="
      (e) => {
        if (e.dataTransfer.types.includes('text/cue')) {
          e.preventDefault();
          e.stopPropagation();
          emit('dropLine', at(e), Number(e.dataTransfer.getData('text/cue')));
        }
      }
    "
  >
    <div
      class="rail"
      :style="{ width: size + 'px' }"
      @pointerdown="down($event)"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="drag = null"
    >
      <div
        class="ruler"
        @pointerdown.stop="down($event, null, 'seek')"
        :style="{
          backgroundSize: px(tickStep) / 5 + 'px 5px',
        }"
      ></div>
      <div
        class="tick"
        v-for="t in ticks"
        :key="t"
        :style="{ left: px(t) + 'px' }"
      >
        {{ stamp(t).slice(t >= 3600000 ? 0 : 3, t % 1000 ? 12 : 8) }}
      </div>
      <canvas ref="canvas"></canvas>
      <div class="lane">
        <div
          class="clip"
          v-for="(c, i) in cues"
          :key="i"
          :class="{
            selected: c === selected,
            bad: c.end > duration || c.end > cues[i + 1]?.start,
          }"
          :style="style(drag?.c === c ? drag : c)"
          @pointerdown.stop="down($event, c, 'move')"
        >
          <i @pointerdown.stop="down($event, c, 'start')"></i
          >{{
            body(c) ||
            (c.type === "title"
              ? "标题页"
              : c.type === "blank"
                ? "空白页"
                : "")
          }}<i @pointerdown.stop="down($event, c, 'end')"></i>
        </div>
        <div
          v-if="pending || drag?.op === 'draw'"
          class="clip ghost"
          :style="style(pending ? { start: pending.start, end: now } : drag)"
        >
          {{ pending?.text }}
        </div>
      </div>
      <div class="needle" :style="{ left: px(now) + 'px' }"></div>
    </div>
    <Teleport to="body">
      <div
        v-if="editing && editorStyle.left"
        class="cue-editor-pop"
        :style="editorStyle"
        @pointerdown.stop
        @wheel.stop
      >
        <slot name="editor" />
      </div>
    </Teleport>
  </div>
</template>
