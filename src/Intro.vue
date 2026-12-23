<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from "vue";
import {
  MousePointer2,
  Pause,
  Play,
  ChevronLeft,
  ChevronRight,
} from "lucide-vue-next";
const emit = defineEmits(["close", "time"]);
const props = defineProps({ full: Boolean });
const steps = [
  {
    id: "welcome",
    title: "拖入音频，开始打轴",
    detail:
      "导入时可以加标题页。已有字幕就一起拖入。帮助里能查快捷键、重播教程或打开 GitHub。",
    duration: 4200,
  },
  ...(props.full
    ? [
        {
          id: "settings",
          title: "先选歌词语言",
          detail:
            "设置里可以选双语顺序、中日韩字形和界面字体，也能限制 LRC 单句时长。",
          target: 'header [title="语言与设置"]',
          start: 900,
          duration: 4200,
        },
      ]
    : []),
  {
    id: "group",
    title: "把两句歌词放在同一屏",
    detail:
      "交替粘贴原文和译文。Shift 点选多句，按 Ctrl / ⌘ + G 分组，加 Shift 拆组。",
    target: ".items .current",
    start: 2900,
    duration: 4400,
  },
  {
    id: "j",
    title: "开唱时按住 J",
    detail: "这一组上屏，预览旁会提示下一组。",
    target: ".track",
    start: 4100,
    end: 7300,
    duration: 3200,
  },
  {
    id: "k",
    title: "按住 J，再按 K",
    detail: "按下 K 就换句，再松开 J。间奏松开所有键。也可以在波形上拖出一句。",
    target: ".track",
    start: 7300,
    end: 9500,
    duration: 3900,
  },
  ...(props.full
    ? [
        {
          id: "landscape",
          title: "选好侧屏版式",
          detail:
            "焦廷标馆用竖屏，演奏厅用横屏。需要补偿大屏拉伸时，打开 LED 拉伸。",
          target: ".layout-bar",
          layout: "landscape",
          start: 5700,
          duration: 3900,
        },
      ]
    : []),
  {
    id: "export",
    title: "保存项目或导出视频",
    detail:
      "顶栏切换横竖屏。导出菜单里有 MP4、项目 JSON 和 SRT、VTT、LRC 字幕。",
    target: 'header [aria-label="导出"]',
    start: 5700,
    layout: props.full ? "landscape" : "portrait",
    duration: 4000,
  },
].map((step) => ({ start: 0, ...step, end: step.end ?? step.start ?? 0 }));
const index = ref(0),
  current = computed(() => steps[index.value]),
  elapsed = ref(0);
const running = ref(false),
  panel = ref(),
  spot = ref(null),
  cursor = ref(null),
  place = ref({});
const keys = computed(() => ["j", "k", "gap"].includes(current.value.id));
let raf, last;
function position() {
  const { id, target, dialog } = current.value;
  const el =
    target &&
    document.querySelector(dialog ? ".v-overlay--active .sheet" : target);
  const card = panel.value;
  if (!card) return;
  const w = innerWidth,
    h = innerHeight,
    cw = card.offsetWidth,
    ch = card.offsetHeight;
  let x = (w - cw) / 2,
    y = (h - ch) / 2;
  if (el) {
    const r = el.getBoundingClientRect();
    const left = Math.max(4, r.left - 6),
      top = Math.max(4, r.top - 6),
      right = Math.min(w - 4, r.right + 6),
      bottom = Math.min(h - 4, r.bottom + 6);
    spot.value = {
      left: left + "px",
      top: top + "px",
      width: right - left + "px",
      height: bottom - top + "px",
    };
    const needle = document.querySelector(".needle")?.getBoundingClientRect();
    cursor.value = {
      left:
        (target === ".track" && needle
          ? needle.left
          : r.left + r.width * (id === "trim" ? 0.98 : 0.5)) + "px",
      top: r.top + r.height * 0.5 + "px",
    };
    if (dialog && left > cw + 12) x = (left - cw) / 2;
    else if (dialog) y = h - ch - 12;
    else if (right + cw + 30 < w && r.height > 80) x = (right + w - cw) / 2;
    else if (top > ch + 32 && r.top > h * 0.45) y = (top - ch) / 2;
    else if (bottom + ch + 32 < h)
      y = bottom + Math.min(56, (h - bottom - ch) / 2);
    if (
      keys.value ||
      [
        "play",
        "drag",
        "trim",
        "resize",
        "portrait",
        "landscape",
        "led",
      ].includes(id)
    ) {
      const side = document
        .querySelector("main section")
        .getBoundingClientRect();
      if (w > 900) {
        x = Math.max(14, (side.right - cw) / 2);
        y = Math.max(68, (side.top + side.bottom - ch) / 2);
      } else y = 64;
    }
  } else {
    spot.value = null;
    cursor.value = null;
  }
  place.value = {
    left: Math.round(x) + "px",
    top: Math.max(6, Math.round(y)) + "px",
  };
}
function draw() {
  const s = current.value;
  emit("time", {
    ...s,
    time: Math.round(
      s.start + ((s.end - s.start) * elapsed.value) / s.duration,
    ),
  });
  nextTick(position);
}
function go(i, manual = true) {
  if (manual) running.value = false;
  index.value = i;
  elapsed.value = manual ? steps[i].duration * 0.48 : 0;
  last = null;
  draw();
  setTimeout(position, 350);
}
function tick(ts) {
  if (running.value && !document.hidden) {
    elapsed.value += last == null ? 0 : Math.min(100, ts - last);
    if (elapsed.value >= current.value.duration) {
      if (index.value === steps.length - 1) {
        running.value = false;
        elapsed.value = current.value.duration;
      } else go(index.value + 1, false);
    } else draw();
  } else if (last == null) position();
  last = ts;
  raf = requestAnimationFrame(tick);
}
function navigate(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === "ArrowLeft" && index.value > 0) go(index.value - 1);
  else if (e.code === "ArrowRight" && index.value < steps.length - 1)
    go(index.value + 1);
  else if (e.code === "Space" && !e.repeat) toggle();
  else return;
  e.preventDefault();
}
function toggle() {
  if (!index.value && !running.value) go(1, false);
  if (!running.value && elapsed.value >= current.value.duration) go(0, false);
  running.value = !running.value;
}
onMounted(() => {
  window.addEventListener("resize", position);
  window.addEventListener("keydown", navigate);
  draw();
  panel.value.focus();
  raf = requestAnimationFrame(tick);
});
onUnmounted(() => {
  window.removeEventListener("resize", position);
  window.removeEventListener("keydown", navigate);
  cancelAnimationFrame(raf);
});
</script>
<template>
  <Teleport to="body">
    <div
      class="tour"
      :class="{
        soft:
          keys ||
          ['select', 'group', 'drag', 'portrait', 'landscape', 'led'].includes(
            current.id,
          ),
      }"
    >
      <div class="tour-shield" :class="{ dark: !spot }" />
      <div v-if="spot" class="spot" :style="spot" />
      <div v-if="cursor" class="cursor" :style="cursor">
        <MousePointer2 /><i :key="index" />
      </div>
      <div
        class="tour-panel v-theme--studio"
        ref="panel"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        :style="place"
      >
        <div class="topline">
          NeroliSubs · {{ props.full ? "完整演示" : "新手教程" }}
          <div class="space" />
          {{ index + 1 }} / {{ steps.length }}
          <v-btn size="small" variant="text" @click="emit('close')"
            >开始打轴</v-btn
          >
        </div>
        <div class="tour-steps">
          <button
            v-for="(step, i) in steps"
            :key="step.id"
            :title="step.title"
            :aria-label="step.title"
            :aria-current="index === i ? 'step' : undefined"
            @click="go(i)"
          >
            <i
              :style="{
                width:
                  (i < index
                    ? 100
                    : i === index
                      ? (elapsed / current.duration) * 100
                      : 0) + '%',
              }"
            />
          </button>
        </div>
        <div aria-live="polite">
          <h2 id="tour-title">{{ current.title }}</h2>
          <p>{{ current.detail }}</p>
        </div>
        <div class="tour-keys" v-if="keys">
          <kbd
            :class="{
              down: current.id === 'j' || (current.id === 'k' && elapsed < 550),
            }"
            >J</kbd
          >
          <kbd :class="{ down: current.id === 'k' }">K</kbd>
        </div>
        <div class="tour-controls">
          <v-btn variant="text" :disabled="!index" @click="go(index - 1)"
            ><ChevronLeft />上一步</v-btn
          >
          <v-btn
            variant="tonal"
            :aria-label="running ? '暂停演示' : '播放演示'"
            @click="toggle"
            ><Pause v-if="running" /><Play v-else />{{
              running ? "暂停" : "自动播放"
            }}</v-btn
          >
          <v-btn
            color="primary"
            variant="flat"
            :disabled="index === steps.length - 1"
            @click="go(index + 1)"
            >下一步<ChevronRight
          /></v-btn>
        </div>
      </div></div
  ></Teleport>
</template>
<style scoped>
.tour {
  position: fixed;
  inset: 0;
  z-index: 10000;
  font: 16px/1.55 var(--ui-font, system-ui);
  color: #fff;
  pointer-events: none;
}
.tour-shield,
.spot {
  position: absolute;
  inset: 0;
  pointer-events: auto;
}
.dark {
  background: #09080bba;
  backdrop-filter: blur(5px);
}
.spot {
  inset: auto;
  border: 2px solid #ffbb96;
  border-radius: 14px;
  box-shadow:
    0 0 0 200vmax #080709aa,
    0 0 22px #ffb58d66;
}
.soft .spot {
  box-shadow: 0 0 0 200vmax #08070942;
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

.tour-panel {
  position: absolute;
  pointer-events: auto;
  width: min(432px, calc(100vw - 24px));
  max-height: calc(100dvh - 16px);
  overflow: auto;
  box-sizing: border-box;
  padding: 24px;
  background: #272428;
  border: 1px solid #ffbb9677;
  box-shadow: 0 18px 70px #000b;
  border-radius: 26px;
  outline: none;
}
.dark ~ .tour-panel {
  width: min(520px, calc(100vw - 24px));
  padding: 32px;
}
.topline,
.tour-controls,
.tour-steps,
.tour-keys {
  display: flex;
  align-items: center;
}
.topline {
  color: #ffc09e;
  font-size: 14px;
  font-weight: 600;
}
.space {
  flex: 1;
}
.tour-steps {
  gap: 3px;
  margin: 4px 0 14px;
}
.tour-steps button {
  flex: 1;
  position: relative;
  height: 22px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.tour-steps button:before,
.tour-steps i {
  position: absolute;
  content: "";
  left: 0;
  top: 9px;
  height: 4px;
  border-radius: 4px;
  background: #61595c;
  width: 100%;
}
.tour-steps i,
.tour-steps button:hover:before {
  background: #ffb58d;
}
h2 {
  font-size: clamp(21px, 2.1vw, 28px);
  line-height: 1.3;
  margin: 0 0 10px;
}
p {
  color: #ded7d5;
  margin: 0;
}
.tour-controls {
  margin-top: 20px;
}
.tour-keys {
  justify-content: center;
  gap: 18px;
  margin: 22px 0 30px;
}
.tour-keys kbd {
  width: min(16vh, 38vw, 168px);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  font: 800 min(11vh, 25vw, 112px)/1 system-ui;
  background: #49454e;
  box-shadow:
    0 9px #18161b,
    inset 0 2px #ffffff35;
  border-radius: 20%;
  transition:
    transform 0.1s,
    background 0.1s;
}
.tour-keys .down {
  background: #ffb58d;
  color: #442513;
  transform: translateY(8px);
  box-shadow:
    0 2px #9b542c,
    0 0 32px #ffb58d44;
}
@media (max-width: 1050px), (max-height: 690px) {
  .tour-panel,
  .dark ~ .tour-panel {
    padding: 16px;
    width: min(354px, calc(100vw - 24px));
    font-size: 14px;
  }
  .tour-controls {
    margin-top: 10px;
  }
  .tour-steps {
    margin: 0 0 4px;
  }
  .tour-controls .v-btn {
    min-width: 0;
    padding: 0 7px;
  }
  .tour-keys {
    margin: 12px 0 20px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .cursor,
  .tour-keys kbd {
    transition: none;
  }
  .cursor i {
    animation: none;
  }
}
.tour-controls {
  justify-content: space-between;
  gap: 4px;
}
.tour-controls .v-btn {
  min-width: 0;
  padding-inline: 10px;
}
.topline .v-btn {
  margin-left: 8px;
}
@media (max-width: 1100px), (max-height: 690px) {
  .tour-controls .v-btn {
    padding-inline: 6px;
    font-size: 13px;
  }
  .tour-controls svg {
    display: none;
  }
}
</style>
