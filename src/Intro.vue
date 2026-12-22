<script setup>
import { computed, ref, onMounted, onUnmounted } from "vue";
import { MousePointer2, Pause, Play, RotateCcw, Check } from "lucide-vue-next";
defineEmits(["close"]);
const steps = [
  [0, 1550, "导入音频，波形会出现在下方"],
  [2300, 3700, "粘贴文稿，每行一句"],
  [4700, 6200, "按住 J 开始第一句"],
  [6900, 7600, "保持 J 按下，再按 K 切到下一句"],
  [9100, 9900, "松开 K 结束这句，留出间奏"],
  [11000, 13100, "拖动波形，给下一句划定时间"],
  [13900, 15300, "从「导出」保存字幕或 MP4"],
];
const lines = ["灯光渐暗", "琴声响起", "幕布缓缓升起"];
const t = ref(0),
  running = ref(!matchMedia("(prefers-reduced-motion: reduce)").matches);
const step = computed(() => steps.findLastIndex(([at]) => at <= t.value));
const clips = [
  [5400, 7400, 5, 29],
  [7400, 9350, 34, 28],
  [11800, 13500, 72, 23],
];
const active = computed(() =>
  clips.findIndex(([a, b]) => t.value >= a && t.value < b),
);
const length = (clip) =>
  clip[3] * Math.min(1, Math.max(0, (t.value - clip[0]) / (clip[1] - clip[0])));
const head = computed(() => {
  const c = clips.findLast(([at]) => at <= t.value);
  return c ? c[2] + length(c) : 0;
});
const moves = [
  [0, 48, 57],
  [1100, 76, 8],
  [2200, 76, 8],
  [3050, 14, 39],
  [3850, 14, 39],
  [4440, 28, 21],
  [4750, 28, 21],
  [5150, 50, 67],
  [10500, 50, 67],
  [11800, 72, 81],
  [13500, 95, 81],
  [13800, 95, 81],
  [14800, 92, 8],
];
const cursor = computed(() => {
  const i = moves.findLastIndex(([at]) => at <= t.value);
  const [at, x, y] = moves[i],
    [end, a, b] = moves[i + 1] || [at + 1, x, y];
  const p = Math.min(1, (t.value - at) / (end - at));
  const f = at === 11800 ? p : p * p * (3 - 2 * p);
  return { left: x + (a - x) * f + "%", top: y + (b - y) * f + "%" };
});
const click = computed(() =>
  [1100, 3050, 4440, 11800, 14800].find((at) => t.value >= at && t.value < 330),
);
const wave = Array.from({ length: 220 }, (_, i) => {
  const envelope = Math.max(
    ...[26, 53, 95, 118, 170, 195].map((x) => Math.exp(-(((i - x) / 14) ** 2))),
  );
  return (
    3 +
    95 *
      envelope *
      (0.24 + 0.76 * Math.abs(Math.sin(i * 12.23) * Math.cos(i * 0.81))) +
    "%"
  );
});
let frame, last;
function tick(time) {
  if (!running.value) return;
  if (last != null && !document.hidden)
    t.value = Math.min(16400, t.value + Math.min(100, time - last));
  last = time;
  if (t.value >= 16400) running.value = false;
  else frame = requestAnimationFrame(tick);
}
function toggle() {
  cancelAnimationFrame(frame);
  if (t.value >= 16400) t.value = 0;
  running.value = !running.value;
  last = null;
  if (running.value) frame = requestAnimationFrame(tick);
}
function jump(i) {
  running.value = false;
  cancelAnimationFrame(frame);
  t.value = steps[i][1];
}
onMounted(() => {
  if (running.value) frame = requestAnimationFrame(tick);
});
onUnmounted(() => cancelAnimationFrame(frame));
</script>
<template>
  <div class="intro">
    <div class="top">
      <strong>NeroliSubs</strong><span>打轴演示</span>
      <div class="space" />
      <v-btn v-if="t < 16400" @click="$emit('close')">跳过</v-btn>
    </div>
    <div class="demo" aria-hidden="true">
      <div class="bar">
        <img src="../mark.svg" alt="" />{{
          t >= 1100 ? "序曲.wav" : "未命名项目"
        }}
        <div class="space" />
        <b :class="{ hit: click === 1100 }">导入</b
        ><b :class="{ hit: t >= 14800 }">导出</b>
      </div>
      <div class="paper">
        <div>文稿 <Check v-if="t < 4440" /></div>
        <div v-if="t < 3050" class="dim">粘贴文稿</div>
        <template v-else
          ><div
            v-for="(line, i) in lines"
            :class="{ current: active === i, done: t >= clips[i][1] }"
          >
            {{ line }}
          </div></template
        >
      </div>
      <div class="screen">
        {{
          active >= 0
            ? lines[active]
            : t >= 14800
              ? "SRT　·　MP4"
              : t < 1100
                ? "拖入音频"
                : ""
        }}
        <small v-if="active === 0 || active === 1"
          >下一句　{{ lines[active + 1] }}</small
        >
      </div>
      <div class="keys">
        <kbd :class="{ down: t >= 5400 && t < 7800 }">J</kbd
        ><kbd :class="{ down: t >= 7400 && t < 9350 }">K</kbd>
      </div>
      <div class="signal">
        <template v-if="t >= 1100"
          ><i v-for="h in wave" :style="{ height: h }"
        /></template>
      </div>
      <div class="blocks">
        <div
          v-for="(c, i) in clips"
          v-show="t > c[0]"
          :style="{ left: c[2] + '%', width: length(c) + '%' }"
        >
          {{ lines[i] }}
        </div>
      </div>
      <div class="playhead" :style="{ left: head + '%' }" />
      <div class="pointer" :style="cursor">
        <MousePointer2 fill="white" /><i v-if="click" :key="click" />
      </div>
    </div>
    <div class="steps">
      <button
        v-for="([, , label], i) in steps"
        :aria-label="label"
        :aria-current="step === i ? 'step' : undefined"
        @click="jump(i)"
        :class="{ lit: i <= step }"
      />
    </div>
    <div class="caption" aria-live="polite">{{ steps[step][2] }}</div>
    <div class="actions">
      <v-btn
        icon
        :aria-label="
          running ? '暂停演示' : t >= 16400 ? '重播演示' : '播放演示'
        "
        @click="toggle"
        ><Pause v-if="running" /><RotateCcw v-else-if="t >= 16400" /><Play
          v-else /></v-btn
      ><span>{{ step + 1 }} / {{ steps.length }}</span>
      <div class="space" />
      <v-btn color="primary" variant="flat" @click="$emit('close')"
        >开始打轴</v-btn
      >
    </div>
  </div>
</template>
<style scoped>
.intro {
  background: #202024;
  border-radius: 24px;
  padding: 12px clamp(12px, 3vw, 26px) 18px;
  overflow: auto;
  color: #f4eff0;
  font:
    14px/1.5 system-ui,
    sans-serif;
}
.top,
.bar,
.actions,
.steps,
.keys,
.signal {
  display: flex;
  align-items: center;
  gap: 8px;
}
.top {
  height: 44px;
  margin-bottom: 8px;
}
.top span,
.actions span,
.dim {
  color: #aba7ac;
  font-size: 12px;
}
.demo {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: #151518;
  border-radius: 16px;
  height: clamp(245px, 44dvh, 385px);
  font-size: clamp(11px, 1.65vw, 14px);
  user-select: none;
  pointer-events: none;
}
.bar {
  height: 16%;
  padding: 0 2%;
  gap: 2%;
  white-space: nowrap;
}
.bar img {
  width: 5%;
  max-width: 24px;
}
.bar b {
  width: 14%;
  text-align: center;
  background: #383438;
  border-radius: 22px;
  padding: 4px 0;
  font-weight: 500;
}
.paper svg {
  width: 14px;
  height: 14px;
}
.bar b.hit,
.paper .current {
  color: #ffcca7;
  background: #614431;
}
.paper,
.screen {
  position: absolute;
  top: 16%;
  bottom: 41%;
  border-radius: 10px;
  overflow: hidden;
}
.paper {
  left: 2%;
  width: 30%;
  background: #27272c;
  padding: 1%;
}
.paper div {
  padding: 3% 5%;
  border-radius: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.paper div:first-child {
  color: #ffb58d;
  display: flex;
  justify-content: space-between;
}
.done {
  opacity: 0.42;
}
.screen {
  background: #0b0b0e;
  left: 34%;
  right: 2%;
  display: grid;
  place-items: center;
  font-size: 1.35em;
}
.screen small {
  position: absolute;
  right: 4%;
  bottom: 6%;
  font-size: 0.64em;
  color: #d4cbca;
}
.keys {
  position: absolute;
  top: 59%;
  height: 15%;
  width: 100%;
  justify-content: center;
  gap: 12px;
}
.keys kbd {
  font: bold 1.24em monospace;
  border-radius: 7px;
  background: #38383e;
  padding: 3px 14px;
  box-shadow: 0 4px #535358;
  transform: translateY(-3px);
}
.keys .down {
  background: #ffb58d;
  color: #502900;
  box-shadow: 0 1px #b17550;
  transform: translateY(1px);
}
.signal {
  height: 14%;
  position: absolute;
  top: 74%;
  width: 100%;
  background: #1e2426;
  gap: 0;
}
.signal i {
  flex: 1;
  background: #65cdbb;
  border-right: 0.5px solid #1e2426;
}
.blocks {
  position: absolute;
  inset: 89% 0 1%;
}
.blocks div {
  position: absolute;
  white-space: nowrap;
  overflow: hidden;
  border-radius: 5px;
  background: #674937;
  color: #ffddc6;
  height: 100%;
  display: grid;
  place-items: center;
}
.playhead {
  position: absolute;
  top: 74%;
  bottom: 0;
  width: 2px;
  background: #ffb58d;
}
.pointer {
  position: absolute;
  filter: drop-shadow(0 1px 2px #000);
  transform: translate(-3px, -3px);
}
.pointer svg {
  color: #29262a;
  width: 26px;
  height: 26px;
}
.pointer i {
  position: absolute;
  top: -12px;
  left: -12px;
  border: 2px solid #ffb58d;
  border-radius: 50%;
  width: 30px;
  height: 30px;
  animation: ripple 0.33s ease-out forwards;
}
@keyframes ripple {
  to {
    transform: scale(1.7);
    opacity: 0;
  }
}
.steps {
  gap: 5px;
  margin: 10px 0 2px;
}
.steps button {
  background: transparent;
  border: 0;
  cursor: pointer;
  flex: 1;
  padding: 10px 0;
}
.steps button:after {
  content: "";
  display: block;
  height: 3px;
  border-radius: 4px;
  background: #48474d;
}
.steps .lit:after {
  background: #ffb58d;
}
.caption {
  font-size: clamp(14px, 2vw, 18px);
  margin-bottom: 14px;
}
@media (max-width: 500px) {
  .paper div {
    padding: 2%;
  }
  .intro {
    border-radius: 16px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .pointer i {
    animation: none;
  }
}
</style>
