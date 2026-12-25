<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { moveBounds } from "./domain/timeline.js";
import { drawWaveform } from "./waveform";
import { body, stamp } from "./formats";
const p = defineProps([
  "cues",
  "duration",
  "peaks",
  "now",
  "zoom",
  "selected",
  "selection",
  "tool",
  "editing",
  "pending",
  "running",
]);
const emit = defineEmits([
  "select",
  "selectRange",
  "extendSelection",
  "toggleSelection",
  "seek",
  "create",
  "resize",
  "moveSelection",
  "dropLine",
  "insertMenu",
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
const size = computed(() => Math.max(width.value, px(p.duration) + width.value));
const style = (c, delta = 0) => ({
  left: px(c.start + delta) + "px",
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
// Anchor the bitmap to the rail so native scrolling moves it with the ticks.
// Keep a margin on both sides and repaint only at window boundaries.
const margin = 1536;
const waveStart = computed(() =>
  Math.max(0, Math.floor(offset.value / margin) * margin - margin),
);
function draw() {
  const el = canvas.value;
  if (!el) return;
  const start = waveStart.value;
  const w = Math.max(1, Math.min(width.value + 3 * margin, size.value - start));
  if (w <= 0) return;
  el.style.left = start + "px";
  el.style.width = w + "px";
  el.width = Math.round(w * devicePixelRatio);
  el.height = Math.round(el.clientHeight * devicePixelRatio);
  const ctx = el.getContext("2d");
  ctx.fillStyle = "#66cfbc";
  if (p.peaks) drawWaveform(ctx, p.peaks, start, p.zoom, el.width / w);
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
  const widthPx = Math.max(250, Math.min(480, trackRect.width - 24));
  let left = r ? r.left + r.width / 2 - widthPx / 2 : trackRect.left + 8;
  left = Math.max(
    trackRect.left + 8,
    Math.min(trackRect.right - widthPx - 8, left),
  );
  left = Math.max(8, Math.min(innerWidth - widthPx - 8, left));
  const next = { left: left + "px", width: widthPx + "px" };
  const above = r ? r.top - 22 : 0;
  if (r && above >= 150) {
    next.bottom = innerHeight - r.top + 10 + "px";
    next.maxHeight = Math.min(above, Math.max(220, trackRect.height)) + "px";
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
  box.value.addEventListener("gesturechange", gestureChange, {
    passive: false,
  });
  box.value.addEventListener("gestureend", gestureEnd, { passive: false });
});
onUnmounted(() => {
  observer.disconnect();
  box.value?.removeEventListener("gesturestart", gestureStart);
  box.value?.removeEventListener("gesturechange", gestureChange);
  box.value?.removeEventListener("gestureend", gestureEnd);
});
watch([waveStart, () => p.peaks, scale, () => p.duration], draw, {
  flush: "post",
});
function reveal(t) {
  const x = px(t);
  const margin = drag.value?.op === "seek" ? 0 : 15;
  if (x < offset.value || x > offset.value + width.value - margin)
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
const highlighted = computed(() => {
  const d = drag.value;
  if (d?.op !== "range" || (d.toggle && d.start === d.end))
    return new Set(p.selection);
  const ids = new Set();
  if (d.start < d.end)
    p.cues.forEach((cue, i) => {
      if (cue.start < d.end && cue.end > d.start) ids.add(i);
    });
  return ids;
});
function down(e, c, op = "draw") {
  if (e.button !== 0 || p.pending || drag.value) return;
  const toggle = c && (e.metaKey || e.ctrlKey) ? c : null;
  if (toggle) {
    c = null;
    op = "range";
  }
  e.preventDefault();
  document.activeElement.blur();
  window.getSelection()?.removeAllRanges();
  if (c && e.shiftKey) {
    emit("extendSelection", c);
    return;
  }
  let t = at(e);
  const group =
    op === "move" &&
    p.selection.length > 1 &&
    highlighted.value.has(p.cues.indexOf(c))
      ? new Set(p.selection)
      : null;
  if (!toggle && !group && (c || op === "range")) emit("select", c);
  let prevEnd = 0,
    nextStart = p.duration;
  if (c) {
    const i = p.cues.indexOf(c);
    for (let k = 0; k < i; k++) prevEnd = Math.max(prevEnd, p.cues[k].end);
    if (i >= 0 && i < p.cues.length - 1) nextStart = p.cues[i + 1].start;
  }
  if (op === "draw") t = nearestBoundary(t);
  drag.value = {
    toggle,
    c,
    op,
    t,
    start: c?.start ?? t,
    end: c?.end ?? t,
    x: e.clientX,
    group,
    bounds: group && moveBounds(p.cues, group, p.duration),
    delta: 0,
    prevEnd,
    nextStart,
  };
  e.currentTarget.setPointerCapture?.(e.pointerId);
  if (op === "seek") emit("seek", t);
}
function move(e) {
  const d = drag.value;
  if (!d) return;
  let t = at(e);
  if (d.op === "seek") emit("seek", t);
  if (d.op === "draw" || d.op === "range") {
    if (d.op === "draw") t = nearestBoundary(t);
    d.start = Math.min(d.t, t);
    d.end = Math.max(d.t, t);
  }
  if (d.op === "start") {
    t =
      Math.abs(t - d.prevEnd) <= snapMs() ? d.prevEnd : nearestBoundary(t, d.c);
    d.start = Math.min(Math.max(t, d.prevEnd), d.end - 50);
  }
  if (d.op === "end") {
    t =
      Math.abs(t - d.nextStart) <= snapMs()
        ? d.nextStart
        : nearestBoundary(t, d.c);
    d.end = Math.max(Math.min(t, d.nextStart), d.start + 50);
  }
  if (d.group) {
    const { min, max } = d.bounds;
    let delta = Math.max(min, Math.min(max, t - d.t));
    if (delta < 0 && delta - min <= snapMs()) delta = min;
    if (delta > 0 && max - delta <= snapMs()) delta = max;
    d.delta = delta;
    return;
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
  if (d.toggle && Math.abs(e.clientX - d.x) < 3) {
    drag.value = null;
    emit("toggleSelection", d.toggle);
    return;
  }
  if (d.group) {
    const click = Math.abs(e.clientX - d.x) < 3;
    if (!click) move(e);
    drag.value = null;
    if (click) {
      emit("select", d.c);
      emit("seek", at(e));
    } else if (d.delta) emit("moveSelection", d.group, d.delta);
    return;
  }
  if (d.op === "seek") emit("seek", at(e));
  if ((d.op === "start" || d.op === "end") && Math.abs(e.clientX - d.x) >= 3)
    move(e);
  if (d.op === "range" && Math.abs(e.clientX - d.x) >= 3) {
    move(e);
    emit("selectRange", [...highlighted.value]);
    drag.value = null;
    return;
  }
  drag.value = null;
  if (d.op === "seek") return;
  if (Math.abs(e.clientX - d.x) < 3) {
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
      :class="{ dragging: drag, drawing: tool === 'draw' }"
      :style="{ width: size + 'px' }"
      @contextmenu.prevent="
        !pending &&
        !drag &&
        emit('insertMenu', at($event), $event.clientX, $event.clientY)
      "
      @pointerdown="down($event)"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="drag = null"
      @lostpointercapture="drag = null"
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
      <canvas
        ref="canvas"
        @pointerdown.stop="
          down(
            $event,
            null,
            $event.shiftKey || tool === 'draw' ? 'draw' : 'seek',
          )
        "
      ></canvas>
      <div
        class="lane"
        @pointerdown.stop="
          down(
            $event,
            null,
            $event.shiftKey || tool === 'draw' ? 'draw' : 'range',
          )
        "
      >
        <div
          v-if="drag?.op === 'range' && drag.start < drag.end"
          class="marquee"
          :style="style(drag)"
        ></div>
        <div
          class="clip"
          v-for="(c, i) in cues"
          :key="i"
          :class="{
            selected:
              highlighted.has(i) || (drag?.op !== 'range' && c === selected),
            bad: c.end > duration || c.end > cues[i + 1]?.start,
          }"
          :style="
            drag?.group?.has(i)
              ? style(c, drag.delta)
              : style(drag?.c === c ? drag : c)
          "
          @dblclick.stop="
            !pending &&
            !$event.shiftKey &&
            !$event.metaKey &&
            !$event.ctrlKey &&
            emit('edit', c)
          "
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
