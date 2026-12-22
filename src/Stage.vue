<script setup>
import { onMounted, onUnmounted, ref, watch, shallowRef, computed } from "vue";
import { createStage } from "./stage";
const props = defineProps(["items", "meta", "layout"]);
const host = ref(),
  canvas = ref(),
  renderer = shallowRef();
let dead = false;
onMounted(async () => {
  const r = await createStage(props.layout, host.value);
  if (dead) return r.remove();
  renderer.value = r;
});
// Ignore playback ticks until the visible content changes.
const content = computed(() => JSON.stringify([props.items, props.meta]));
watch([renderer, content], ([r], _, cleanup) => {
  if (!r) return;
  let stale = false;
  cleanup(() => (stale = true));
  const ctx = canvas.value.getContext("2d", { alpha: false });
  r.preview(ctx, props.items, props.meta, () => !dead && !stale).catch((e) => {
    if (!stale) console.warn(e);
  });
});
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
  </div>
</template>
