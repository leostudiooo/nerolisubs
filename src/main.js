import { createStage, layouts } from "./stage";
import { createApp } from "vue";
import "vuetify/styles";
import { createVuetify } from "vuetify";
import {
  VApp,
  VBtn,
  VDialog,
  VCard,
  VSnackbar,
  VTextField,
  VSelect,
  VSwitch,
  VIcon,
  VOverlay,
  VList,
  VListItem,
} from "vuetify/components";
import App from "./App.vue";
import "./style.css";
if (window.__TAURI_INTERNALS__ && window.__NEROLI_RENDER__) {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  import("./movie.js")
    .then(async ({ renderMovie }) => {
      const { cues, meta, action, at, acceptRisk } =
        await invoke("render_plan");
      if (action === "preview") {
        const layout = layouts[meta.layout];
        const canvas = document.createElement("canvas");
        canvas.width = layout.width;
        canvas.height = layout.height;
        const stage = await createStage(layout);
        const items = cues.filter((c) => c.start <= at && at < c.end);
        await stage.prepare(items, meta);
        const over = await stage.paint(canvas.getContext("2d"), items, meta);
        await invoke("preview_warning", { over });
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        stage.remove();
        return invoke("render_save", new Uint8Array(await png.arrayBuffer()));
      }
      const audio = meta.audioBase64
        ? new File(
            [
              Uint8Array.fromBase64
                ? Uint8Array.fromBase64(meta.audioBase64)
                : Uint8Array.from(atob(meta.audioBase64), (c) =>
                    c.charCodeAt(0),
                  ),
            ],
            meta.audio?.split("/").pop() || "song.wav",
          )
        : new Blob([await invoke("render_audio")]);
      if (action === "qc" || action === "fix") {
        const { inspect } = await import("./quality");
        const signal = new AbortController().signal;
        const result = await inspect(audio, signal, null);
        if (action === "qc") return invoke("report", { value: result });
        if (result.level === 2 && !acceptRisk)
          throw Error("存在人工处理项，请先运行 qc，确认后添加 --accept-risk");
        if (result.items.some((i) => i.level === 1)) {
          const fixed = await inspect(audio, signal, result);
          meta.audio = "./" + fixed.name;
          meta.audioType = fixed.type;
          meta.audioBase64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = reject;
            reader.readAsDataURL(fixed);
          });
          const manual = result.level === 2;
          meta.quality = {
            ...result,
            level: manual ? 2 : 0,
            status: manual ? "仍需人工处理" : "已修复",
            fixed: true,
            items: result.items.filter((i) => i.level !== 1),
          };
        } else meta.quality = result;
        return invoke(
          "render_save",
          new TextEncoder().encode(JSON.stringify(meta)),
        );
      }
      const video = await renderMovie(audio, cues, meta, () => {}, meta.layout);
      await invoke("render_save", new Uint8Array(await video.arrayBuffer()));
    })
    .catch((error) => invoke("render_error", { message: String(error) }));
} else
  createApp(App)
    .use(
      createVuetify({
        components: {
          VApp,
          VBtn,
          VDialog,
          VCard,
          VSnackbar,
          VTextField,
          VSelect,
          VSwitch,
          VIcon,
          VOverlay,
          VList,
          VListItem,
        },
        theme: {
          defaultTheme: "studio",
          themes: {
            studio: {
              dark: true,
              colors: {
                background: "#141416",
                surface: "#212124",
                primary: "#ffb58d",
              },
            },
          },
        },
        defaults: {
          VBtn: { rounded: "xl", variant: "text" },
          VTextField: {
            density: "compact",
            variant: "outlined",
            hideDetails: true,
          },
        },
      }),
    )
    .mount("#app");

if (
  import.meta.env.PROD &&
  (location.protocol === "https:" || location.hostname === "localhost") &&
  !window.__TAURI_INTERNALS__ &&
  "serviceWorker" in navigator
) {
  navigator.serviceWorker.register("/sw.js").catch(console.error);
}
