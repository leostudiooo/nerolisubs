<script setup>
import { ref, onMounted, onUnmounted } from "vue";
import { MousePointer2, Pause, Play } from "lucide-vue-next";
const emit = defineEmits(["close", "time"]);
const props = defineProps(["zoom"]);
const steps = [
  [0, "为演出侧屏制作歌词视频"],
  [1800, "导入歌曲，在前奏展示曲名"],
  [3900, "粘贴双语歌词，选中两句按 ⌘ / Ctrl + G 同屏"],
  [5900, "开唱时按住 J，两组原文和译文一起上屏"],
  [9100, "按住 J 时按下 K，连续切句"],
  [11300, "松开 K，间奏留白"],
  [12600, "拖过波形，标记最后一句"],
  [14900, "导出侧屏 MP4"],
];
const t = ref(0),
  running = ref(!matchMedia("(prefers-reduced-motion: reduce)").matches),
  pos = ref({ x: innerWidth * 0.5, y: innerHeight * 0.5 }),
  keyPos = ref({ left: "50%", top: "75%" }),
  click = ref(false);
let raf, last;
function targetAt(time) {
  const buttons = [...document.querySelectorAll("header button")];
  const el =
    time < 2200
      ? buttons.find((b) => b.textContent.includes("导入"))
      : time < 4800
        ? document.querySelector(".draft")
        : time < 14900
          ? document.querySelector(".track canvas")
          : buttons.find((b) => b.textContent.includes("导出"));
  if (!el) return;
  const r = el.getBoundingClientRect();
  pos.value = {
    x:
      r.left +
      (el.tagName === "CANVAS"
        ? (Math.max(0, time - 1800) * props.zoom) / 1000
        : r.width * 0.5),
    y: r.top + r.height * 0.5,
  };
  const keys = [...document.querySelectorAll(".hints kbd")];
  if (keys[1]?.offsetWidth && innerWidth > 960) {
    const r = keys[1].getBoundingClientRect();
    keyPos.value = { left: r.left - 4 + "px", top: r.top - 4 + "px" };
  } else keyPos.value = { left: "16px", top: "64px" };
}
function tick(ts) {
  if (!running.value) return;
  if (last != null && !document.hidden)
    t.value = Math.min(16900, t.value + Math.min(100, ts - last));
  last = ts;
  emit("time", t.value);
  targetAt(t.value);
  click.value = [1800, 3900, 12600, 15000].some(
    (x) => t.value >= x && t.value < x + 220,
  );
  if (t.value >= 16900) {
    running.value = false;
    emit("close");
    return;
  }
  raf = requestAnimationFrame(tick);
}
function toggle() {
  cancelAnimationFrame(raf);

  running.value = !running.value;
  last = null;
  if (running.value) raf = requestAnimationFrame(tick);
}
function skip(i) {
  running.value = false;
  cancelAnimationFrame(raf);
  t.value = [1600, 3700, 5700, 7600, 10300, 11800, 13800, 15800][i];
  emit("time", t.value);
  targetAt(t.value);
}
onMounted(() => {
  targetAt(0);
  if (running.value) raf = requestAnimationFrame(tick);
});
onUnmounted(() => {
  cancelAnimationFrame(raf);
});
</script>
<template>
  <div class="tour" aria-live="polite">
    <div class="tour-shield" />
    <div class="cursor" :style="{ left: pos.x + 'px', top: pos.y + 'px' }">
      <MousePointer2 /><i v-if="click" />
    </div>
    <div class="tour-keys" :style="keyPos" v-if="t >= 5900 && t < 11300">
      <kbd :class="{ down: t >= 5900 && t < 9400 }">J</kbd
      ><kbd :class="{ down: t >= 9100 && t < 11300 }">K</kbd>
    </div>
    <div class="tour-panel">
      <strong>NeroliSubs</strong
      ><span
        >{{ steps.reduce((n, [at], i) => (t >= at ? i : n), 0) + 1 }} /
        {{ steps.length }}</span
      >
      <div class="tour-steps">
        <button
          v-for="([, label], i) in steps"
          :aria-label="label"
          :class="{ lit: t >= steps[i][0] }"
          @click="skip(i)"
        />
      </div>
      <div>
        {{
          steps.reduce((s, [at, label]) => (t >= at ? label : s), steps[0][1])
        }}
      </div>
      <div class="tour-controls">
        <v-btn
          icon
          :aria-label="running ? '暂停演示' : '播放演示'"
          @click="toggle"
          ><Pause v-if="running" /><Play v-else
        /></v-btn>
        <div class="space" />
        <v-btn @click="$emit('close')">跳过</v-btn
        ><v-btn color="primary" variant="flat" @click="$emit('close')"
          >开始打轴</v-btn
        >
      </div>
    </div>
  </div>
</template>
<style scoped>
.tour {
  position: fixed;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  font-family:
    "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif;
}
.tour-shield {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
}
.cursor {
  position: fixed;
  transform: translate(-3px, -3px);
  filter: drop-shadow(0 1px 2px #000);
  transition:
    left 0.12s linear,
    top 0.12s linear;
  color: #242328;
}
.cursor svg {
  width: 28px;
  height: 28px;
  fill: white;
}
.cursor i {
  position: absolute;
  left: -9px;
  top: -9px;
  width: 24px;
  height: 24px;
  border: 2px solid #ffb58d;
  border-radius: 50%;
  animation: ripple 0.35s ease-out forwards;
}
@keyframes ripple {
  to {
    transform: scale(1.8);
    opacity: 0;
  }
}
.tour-keys {
  position: fixed;
  display: flex;
  gap: 12px;
}
.tour-keys kbd {
  font: bold 20px monospace;
  padding: 4px 17px;
  background: #38383e;
  border-radius: 8px;
  box-shadow: 0 4px #65626a;
  color: white;
}
.tour-keys .down {
  background: #ffb58d;
  color: #422814;
  transform: translateY(3px);
  box-shadow: 0 1px #a66c45;
}
.tour-panel {
  pointer-events: auto;
  position: fixed;
  right: 18px;
  bottom: 18px;
  width: min(370px, calc(100vw - 28px));
  box-sizing: border-box;
  padding: 14px 16px;
  background: #202024f2;
  border: 1px solid #ffffff1c;
  border-radius: 16px;
  color: #f4eff0;
  box-shadow: 0 14px 50px #0008;
  font-size: 14px;
}
.tour-panel strong {
  font-size: 14px;
}
.tour-panel > span {
  float: right;
  color: #b4adb0;
  font-size: 12px;
}
.tour-steps {
  display: flex;
  gap: 5px;
  margin: 11px 0;
}
.tour-steps button {
  flex: 1;
  height: 4px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: #49474d;
}
.tour-steps button.lit {
  background: #ffb58d;
}
.tour-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}
.space {
  flex: 1;
}
</style>
