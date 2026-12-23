<script setup>
import { onMounted, onUnmounted, ref, watch, shallowRef, computed } from "vue";
import { createStage } from "./stage";
const props = defineProps(["items", "meta", "layout", "fontBatch"]);
const host = ref(),
  canvas = ref(),
  renderer = shallowRef();
const warning = ref("");
let dead = false;
onMounted(async () => {
  const r = await createStage(props.layout, host.value);
  if (dead) return r.remove();
  renderer.value = r;
});
// Ignore playback ticks until the visible content changes.
const content = computed(() => {
  const { background, ...meta } = props.meta;
  return JSON.stringify([props.items, meta]);
});
watch(
  [renderer, content, () => props.meta.background, () => props.fontBatch],
  ([r], _, cleanup) => {
    if (!r) return;
    let stale = false;
    cleanup(() => (stale = true));
    const ctx = canvas.value.getContext("2d", { alpha: false });
    r.preview(
      ctx,
      props.items,
      props.meta,
      () => !dead && !stale,
      (over) => (warning.value = over ? "超出上半屏安全区" : ""),
      props.fontBatch,
    ).catch((e) => {
      if (!stale) {
        warning.value = "预览失败，请检查背景图或字体";
        console.warn(e);
      }
    });
  },
);
onUnmounted(() => {
  dead = true;
  renderer.value?.remove();
});
</script>
<template>
  <div ref="host" class="preview">
    <canvas
      ref="canvas"
      :width="layout.width"
      :height="layout.height"
      aria-label="侧屏预览"
    />
    <span class="safe-warning" role="status" v-if="warning">{{ warning }}</span>
  </div>
</template>
