<script setup>
import { onMounted, onUnmounted, ref, watchEffect, shallowRef } from "vue";
import { createStage } from "./stage";
import { fontCSS } from "./fonts";
const props = defineProps(["items", "meta"]);
const host = ref(),
  renderer = shallowRef();
let observer,
  dead = false;
onMounted(async () => {
  const r = await createStage(1080, 1920, 1080, 1920, host.value);
  if (dead) return r.remove();
  renderer.value = r;
  observer = new ResizeObserver(() => {
    const el = host.value;
    if (el)
      r.frame.style.transform =
        "translate(-50%,-50%) scale(" +
        Math.min(el.clientWidth / 1080, el.clientHeight / 1920) +
        ")";
  });
  observer.observe(host.value);
});
watchEffect((cleanup) => {
  const r = renderer.value;
  if (!r) return;
  let stale = false;
  cleanup(() => (stale = true));
  r.render(props.items, props.meta);
  const doc = r.frame.contentDocument;
  fontCSS(doc.getElementById("stage"))
    .then((css) => {
      if (!stale) doc.querySelector("#fonts").textContent = css;
    })
    .catch(() => {});
});
onUnmounted(() => {
  dead = true;
  observer?.disconnect();
  renderer.value?.remove();
});
</script>
<template><div ref="host" class="preview"></div></template>
