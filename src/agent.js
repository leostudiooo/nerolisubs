import { ref, reactive, onUnmounted } from "vue";
import {
  GUI_MCP_SERVER_NAME,
  GUI_TOOL_PREFIX,
  resolveGuiTool,
  runGuiTool,
} from "./gui-mcp.js";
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
  const model = !native && (document.modelContext ?? navigator.modelContext);
  const web = typeof model?.registerTool === "function";
  let timer, controller;
  async function dispatch(name, args) {
    try {
      const value = await runGuiTool(
        session,
        context,
        (at) => frame(read(), at),
        name,
        args,
        {
          preserveLegacyErrors: !String(name).startsWith(GUI_TOOL_PREFIX),
        },
      );
      status.value = "最近调用了 " + resolveGuiTool(name).canonical;
      return { value };
    } catch (e) {
      status.value = e.message;
      return {
        error: {
          message: e.message,
          code: e.code,
          index: e.index,
          current: e.current,
        },
      };
    }
  }
  function disconnectWeb() {
    controller?.abort();
    controller = undefined;
    info.value = null;
    status.value = "";
  }
  async function connectWeb() {
    if (info.value) return disconnectWeb();
    controller = new AbortController();
    const { signal } = controller;
    const { registerTools } = await import("./webmcp.js");
    signal.throwIfAborted();
    await registerTools(model, signal, dispatch);
    signal.throwIfAborted();
    info.value = { web: true, mode: "gui", server: GUI_MCP_SERVER_NAME };
  }
  async function poll(connection) {
    try {
      const pair = await native.invoke("agent_next");
      if (connection !== info.value) return;
      if (pair) {
        const [key, data] = pair;
        const { name, args, expires } = JSON.parse(data);
        if (!(expires > Date.now())) return;
        const reply = await dispatch(name, args);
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
    if (web) {
      try {
        status.value = "";
        await connectWeb();
      } catch (error) {
        disconnectWeb();
        if (error.name !== "AbortError")
          status.value = "连接失败：" + error.message;
      } finally {
        pending.value = false;
      }
      return;
    }
    if (!native) {
      pending.value = false;
      return;
    }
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
  if (web) window.addEventListener("pagehide", disconnectWeb);
  onUnmounted(() => {
    window.removeEventListener("pagehide", disconnectWeb);
    if (web) disconnectWeb();
    else if (info.value) toggle();
  });
  return reactive({ info, status, pending, toggle, web });
}
