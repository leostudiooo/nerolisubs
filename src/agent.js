import { ref, reactive, onUnmounted } from "vue";
import { runAgent } from "./domain/agent.js";
import { createStage, layouts } from "./stage.js";

async function frame({ meta, cues }, at) {
  const layout = layouts[meta.layout];
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const stage = await createStage(layout);
  try {
    const items = cues.filter((c) => c.start <= at && at < c.end);
    await stage.prepare(items, meta);
    const over = await stage.paint(canvas.getContext("2d"), items, meta);
    return { over, png: canvas.toDataURL().split(",")[1] };
  } finally {
    stage.remove();
  }
}

export function useAgent(session, read, context) {
  const info = ref(null),
    status = ref(""),
    pending = ref(false);
  const native = window.__TAURI_INTERNALS__;
  let timer;
  async function poll(connection) {
    try {
      const pair = await native.invoke("agent_next");
      if (connection !== info.value) return;
      if (pair) {
        const [key, data] = pair;
        let reply;
        try {
          const { name, args, expires } = JSON.parse(data);
          if (!(expires > Date.now())) return;
          const value = await runAgent(
            session,
            context,
            (at) => frame(read(), at),
            name,
            args,
          );
          reply = { value };
          status.value = "最近调用 · " + name;
        } catch (e) {
          reply = {
            error: {
              message: e.message,
              code: e.code,
              index: e.index,
              current: e.current,
            },
          };
          status.value = e.message;
        }
        if (connection === info.value)
          await native.invoke("agent_reply", {
            key,
            data: JSON.stringify(reply),
          });
      }
    } catch (e) {
      status.value = String(e);
    } finally {
      if (connection === info.value)
        timer = setTimeout(() => poll(connection), 250);
    }
  }
  async function toggle() {
    if (pending.value) return;
    pending.value = true;
    clearTimeout(timer);
    const enabled = !info.value;
    info.value = null;
    status.value = "";
    try {
      info.value = await native.invoke("connect_agent", { enabled });
      if (info.value) poll(info.value);
    } catch (e) {
      status.value = String(e);
    } finally {
      pending.value = false;
    }
  }
  onUnmounted(() => {
    if (info.value) toggle();
  });
  return reactive({ info, status, pending, toggle });
}
