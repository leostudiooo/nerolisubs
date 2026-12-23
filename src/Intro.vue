<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from "vue";
import {
  MousePointer2,
  Pause,
  Play,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  FileAudio,
  ArrowRight,
} from "lucide-vue-next";

const emit = defineEmits(["close", "time"]);
const steps = [
  { title: "导入音频和文稿", duration: 3700 },
  { title: "两句同屏", duration: 3400 },
  { title: "J / K 交替打轴", duration: 6400 },
  { title: "拖动波形打轴", duration: 3200 },
  { title: "导出视频", duration: 2700 },
];
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const index = ref(0),
  elapsed = ref(0),
  playing = ref(!reduced);
const current = computed(() => steps[index.value]);
const ended = computed(() => elapsed.value >= current.value.duration);
const continuous = ref(!reduced);
const panel = ref(),
  pointer = ref(),
  phase = ref("");
const keys = computed(() => {
  const t = elapsed.value;
  if (index.value === 2)
    return [
      ["J", t >= 400 && t < 3970],
      ["K", t >= 3600 && t < 5800],
    ];
  if (index.value === 1) {
    if (t < 1850) return [["Shift", t >= 780 && t < 1650]];
    return [
      [mac ? "⌘" : "Ctrl", t >= 1900 && t < 2780],
      ["G", t >= 2170 && t < 2780],
    ];
  }
  if (phase.value === "paste")
    return [
      [mac ? "⌘" : "Ctrl", true],
      ["V", true],
    ];
  return [];
});

// Each chapter can be replayed or entered directly, including after a resize.
function scene(i, t) {
  switch (i) {
    case 0:
      if (t < 1120) return ["file", 0, ".empty"];
      if (t < 1930) return ["title", t - 1120, ".draft"];
      if (t < 2850) return ["paste", t - 1120, ".draft"];
      return ["done", t - 1120, 'nav [title="完成编辑"]'];
    case 1:
      if (t < 900) return ["first", 2900, ".items .item:first-child"];
      if (t < 2200) return ["both", 2900, ".items .item:nth-child(2)"];
      return ["group", 2900];
    case 2:
      if (t < 400) return ["ready", 3700 + t];
      if (t < 3600) return ["j", 3700 + t];
      if (t < 5800) return ["k", 3700 + t];
      return ["gap", 3700 + t];
    case 3:
      if (t < 480) return ["aim", 10800, ".needle"];
      if (t < 2780) return ["drag", 10800 + t - 480, ".needle"];
      return ["drop", 13099, ".needle"];
    default:
      return t < 1000
        ? ["export", 5600, 'header [aria-label="导出"]']
        : ["mp4", 5600, ".tour-dialog .sheet > .v-btn"];
  }
}

let raf, last;
function draw() {
  const [id, time, target] = scene(index.value, elapsed.value);
  phase.value = id;
  emit("time", { id, time: Math.round(time) });
  nextTick(() => {
    if (!panel.value) return;
    const el = target && document.querySelector(target);
    if (!el) {
      pointer.value = null;
      return;
    }
    const r = el.getBoundingClientRect();
    const file = id === "file",
      draft = target === ".draft";
    const progress = file && !reduced ? Math.min(elapsed.value / 850, 1) : 1;
    pointer.value = {
      left:
        (draft ? r.left + 35 : r.left + r.width * (id === "mp4" ? 0.87 : 0.5)) -
        (1 - progress) * Math.min(280, innerWidth * 0.3) +
        "px",
      top:
        (draft
          ? r.top + 30
          : r.top + r.height * (target === ".needle" ? 0.42 : 0.5)) +
        (1 - progress) * 100 +
        "px",
    };
  });
}
function tick(ts) {
  if (!playing.value) return;
  if (!document.hidden) {
    elapsed.value = Math.min(
      current.value.duration,
      elapsed.value + (last == null ? 0 : Math.min(80, ts - last)),
    );
    if (ended.value) {
      if (continuous.value && index.value < steps.length - 1) {
        index.value++;
        elapsed.value = 0;
      } else {
        playing.value = false;
        if (continuous.value) {
          emit("close");
          return;
        }
      }
    }
    draw();
  }
  last = ts;
  if (playing.value) raf = requestAnimationFrame(tick);
}
function start() {
  cancelAnimationFrame(raf);
  last = null;
  playing.value = true;
  raf = requestAnimationFrame(tick);
}
function go(i) {
  if (i < 0 || i >= steps.length) return;
  continuous.value = false;
  index.value = i;
  elapsed.value = reduced ? [2300, 2550, 3750, 2050, 1800][i] : 0;
  draw();
  if (!reduced) start();
  else playing.value = false;
}
function toggle() {
  if (playing.value) {
    playing.value = false;
    cancelAnimationFrame(raf);
    return;
  }
  if (ended.value) {
    index.value = (index.value + 1) % steps.length;
    elapsed.value = 0;
  }
  continuous.value = true;
  start();
}
function navigate(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
  if (e.code === "ArrowLeft") go(index.value - 1);
  else if (e.code === "ArrowRight") go(index.value + 1);
  else if (e.code === "Space") toggle();
  else return;
  e.preventDefault();
}
onMounted(() => {
  window.addEventListener("resize", draw);
  window.addEventListener("keydown", navigate);
  panel.value.focus({ preventScroll: true });
  if (reduced) go(0);
  else {
    draw();
    start();
  }
});
onUnmounted(() => {
  cancelAnimationFrame(raf);
  window.removeEventListener("resize", draw);
  window.removeEventListener("keydown", navigate);
});
</script>
<template>
  <div
    class="tour-panel"
    ref="panel"
    tabindex="-1"
    role="group"
    aria-label="新手演示"
  >
    <b>演示</b>
    <v-btn
      icon
      variant="text"
      title="上一步"
      aria-label="上一步"
      :disabled="index === 0"
      @click="go(index - 1)"
      ><ChevronLeft
    /></v-btn>
    <v-btn
      icon
      color="primary"
      variant="tonal"
      :aria-label="playing ? '暂停演示' : '播放演示'"
      @click="toggle"
    >
      <Pause v-if="playing" fill="currentColor" /><RotateCcw
        v-else-if="ended && index === steps.length - 1"
      /><Play v-else fill="currentColor" />
    </v-btn>
    <v-btn
      icon
      variant="text"
      title="下一步"
      aria-label="下一步"
      :disabled="index === steps.length - 1"
      @click="go(index + 1)"
      ><ChevronRight
    /></v-btn>
    <div class="tour-steps">
      <button
        v-for="(s, i) in steps"
        :key="s.title"
        :title="s.title"
        :aria-label="s.title"
        :aria-current="i === index ? 'step' : undefined"
        @click="go(i)"
      >
        <i
          :style="{
            transform:
              'scaleX(' +
              (i < index ? 1 : i > index ? 0 : elapsed / current.duration) +
              ')',
          }"
        />
      </button>
    </div>
    <v-btn variant="flat" color="primary" @click="emit('close')"
      >开始打轴<ArrowRight
    /></v-btn>
  </div>
  <Teleport to="main section">
    <div
      v-if="keys.length"
      aria-hidden="true"
      class="tour-keys"
      :class="{ large: index === 2 }"
    >
      <kbd v-for="[key, down] in keys" :key="key" :class="{ down }">{{
        key
      }}</kbd>
    </div>
  </Teleport>
  <div
    v-if="pointer"
    aria-hidden="true"
    class="tour-pointer"
    :class="{ tracking: index === 3 || phase === 'file' }"
    :style="pointer"
  >
    <span v-if="phase === 'file'"><FileAudio />末班车.wav</span>
    <i :key="phase" v-if="!['file', 'aim', 'title'].includes(phase)" />
    <MousePointer2 />
  </div>
</template>
<style scoped>
.tour-panel {
  z-index: 2500;
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: center;
  width: min(660px, calc(100% - 24px));
  padding: 8px 10px 8px 22px;
  margin: 12px 0;
  border-radius: 32px;
  background: #332c29;
  box-shadow:
    0 0 0 1px #ffb58d50,
    0 6px 20px #0003;
  outline: none;
  flex: none;
}
.tour-panel b {
  color: var(--accent);
  margin-right: 10px;
  white-space: nowrap;
}
.tour-steps {
  display: flex;
  flex: 1;
  gap: 5px;
  margin: 0 14px 0 8px;
}
.tour-steps button {
  position: relative;
  background: transparent;
  border: 0;
  padding: 0;
  flex: 1;
  height: 36px;
  cursor: pointer;
}
.tour-steps button:before,
.tour-steps i {
  content: "";
  position: absolute;
  inset: 15px 0;
  border-radius: 6px;
  background: #6a5b54;
}
.tour-steps button:hover:before,
.tour-steps button[aria-current]:before {
  background: #a57c64;
}
.tour-steps i {
  background: var(--accent);
  transform-origin: left;
}
.tour-keys {
  order: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 12px 6px 22px;
  background: #212124;
}
.tour-keys kbd {
  display: grid;
  place-items: center;
  min-width: 58px;
  padding: 0 16px;
  height: 50px;
  border-radius: 13px;
  background: #464349;
  box-shadow:
    0 6px #121215,
    inset 0 1px #fff3;
  font: 600 24px/1 var(--ui-font);
  transition:
    transform 0.08s,
    background 0.08s;
}
.tour-keys.large {
  padding-block: 8px clamp(18px, 4vh, 48px);
  flex: none;
}
.large kbd {
  width: min(13vw, 17vh, 166px);
  height: auto;
  aspect-ratio: 1;
  min-width: 0;
  padding: 0;
  font: 700 min(9vw, 11vh, 112px)/1 system-ui;
  border-radius: 20%;
}
.tour-keys .down {
  transform: translateY(5px);
  background: #ffb58d;
  color: #472512;
  box-shadow:
    0 2px #a55b36,
    0 0 24px #ffb58d1a;
}
.tour-pointer {
  position: fixed;
  pointer-events: none;
  z-index: 3100;
  color: #19171a;
  transition:
    left 0.28s,
    top 0.28s;
}
.tour-pointer.tracking {
  transition: none;
}
.tour-pointer svg.lucide {
  width: 32px;
  height: 32px;
  fill: white;
  filter: drop-shadow(0 2px 3px #0009);
}
.tour-pointer span {
  position: absolute;
  bottom: 100%;
  right: 0;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 8px;
  background: #ffcfb5;
  padding: 10px 16px;
  border-radius: 14px;
  box-shadow: 0 8px 22px #0007;
  font-weight: 600;
}
.tour-pointer span svg.lucide {
  width: 22px;
  height: 22px;
  fill: none;
  filter: none;
}
.tour-pointer i {
  position: absolute;
  left: -13px;
  top: -13px;
  width: 32px;
  height: 32px;
  border: 2px solid #ffb58d;
  border-radius: 50%;
  opacity: 0;
  animation: ripple 0.5s 0.24s ease-out;
}
.tour-pointer.tracking i {
  animation-delay: 0s;
}
@keyframes ripple {
  from {
    opacity: 1;
    transform: scale(0.4);
  }
  to {
    opacity: 0;
    transform: scale(1.85);
  }
}
@media (max-width: 560px) {
  .tour-panel {
    padding: 5px;
    gap: 0;
    margin: 8px 0;
  }
  .tour-panel b,
  .tour-panel .v-btn:last-child svg {
    display: none;
  }
  .tour-panel .v-btn:last-child {
    padding: 0 10px;
  }
  .tour-steps {
    margin: 0 8px;
    gap: 3px;
  }
  .tour-keys kbd {
    height: 36px;
    min-width: 38px;
    font-size: 18px;
    padding: 0 6px;
  }
  .large kbd {
    width: 17vw;
    height: 17vw;
    font-size: 12vw;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tour-pointer,
  .tour-keys kbd {
    transition: none;
  }
  .tour-pointer i {
    animation: none;
  }
}
</style>
