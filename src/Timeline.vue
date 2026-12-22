<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { body, stamp } from "./formats";
const p = defineProps([
  "cues",
  "duration",
  "peaks",
  "now",
  "zoom",
  "selected",
  "pending",
  "running",
]);
const emit = defineEmits(["select", "seek", "create", "resize", "dropLine"]);
const box = ref(),
  canvas = ref(),
  offset = ref(0),
  width = ref(900),
  drag = ref();
const scale = computed(() => p.zoom / 1000);
const px = (t) => t * scale.value;
const size = computed(() => Math.max(width.value, px(p.duration)));
const style = (c) => ({
  left: px(c.start) + "px",
  width: Math.max(3, px(c.end - c.start)) + "px",
});
const ticks = computed(() => {
  const step = [500, 1000, 2000, 5000, 10000, 30000, 60000].find(
    (t) => px(t) >= 72,
  );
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
  ctx.scale(d, d);
  ctx.fillStyle = "#66cfbc";
  const data = p.peaks;
  if (!data) return;
  const stride = data.length / px(p.duration);
  for (let x = 0; x < w; x += 2) {
    const i = (offset.value + x) * stride;
    let peak = 0;
    for (let j = Math.floor(i); j < i + 2 * stride && j < data.length; j++)
      peak = Math.max(peak, data[j]);
    const height = Math.max(1, Math.sqrt(peak) * h * 0.94);
    ctx.fillRect(x, (h - height) / 2, 1.45, height);
  }
}
let observer;
onMounted(() => {
  observer = new ResizeObserver(() => {
    width.value = box.value.clientWidth;
    draw();
  });
  observer.observe(box.value);
});
onUnmounted(() => observer.disconnect());
watch([offset, () => p.peaks, scale, () => p.duration], draw, {
  flush: "post",
});
function reveal(t) {
  const x = px(t);
  if (x < offset.value || x > offset.value + width.value - 15)
    box.value.scrollLeft = x - width.value * 0.2;
}
defineExpose({ reveal });
watch(
  () => p.now,
  (t) => {
    if (p.running) reveal(t);
  },
);
watch(scale, () => (box.value.scrollLeft = px(p.now) - width.value * 0.25), {
  flush: "post",
});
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
function down(e, c, op = "draw") {
  if (e.button !== 0 || p.pending) return;
  document.activeElement.blur();
  const t = at(e);
  if (c) emit("select", c);
  drag.value = {
    c,
    op,
    t,
    start: c?.start ?? t,
    end: c?.end ?? t,
    x: e.clientX,
  };
  e.currentTarget.setPointerCapture(e.pointerId);
}
function move(e) {
  const d = drag.value;
  if (!d) return;
  const t = at(e);
  if (d.op === "seek") emit("seek", t);
  if (d.op === "draw") {
    d.start = Math.min(d.t, t);
    d.end = Math.max(d.t, t);
  }
  if (d.op === "start") d.start = Math.min(t, d.end - 50);
  if (d.op === "end") d.end = Math.max(t, d.start + 50);
  if (d.op === "move") {
    const len = d.c.end - d.c.start;
    d.start = Math.max(0, Math.min(p.duration - len, d.c.start + t - d.t));
    d.end = d.start + len;
  }
}
function up(e) {
  const d = drag.value;
  if (!d) return;
  drag.value = null;
  if (Math.abs(e.clientX - d.x) < 3 || d.op === "seek") emit("seek", at(e));
  else if (d.end - d.start >= 50) {
    if (d.c) emit("resize", d.c, d.start, d.end);
    else emit("create", d.start, d.end);
  }
}
function wheel(e) {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    e.preventDefault();
    box.value.scrollLeft += e.deltaY;
  }
}
</script>
<template>
  <div
    class="track"
    ref="box"
    @scroll="offset = box.scrollLeft"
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
          backgroundSize: px(ticks[1] - ticks[0] || 1000) / 5 + 'px 5px',
        }"
      ></div>
      <div
        class="tick"
        v-for="t in ticks"
        :key="t"
        :style="{ left: px(t) + 'px' }"
      >
        {{ stamp(t).slice(t >= 3600000 ? 0 : 3, t % 1000 ? 10 : 8) }}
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
  </div>
</template>
