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
  import("./desktop-job.js")
    .then(({ runDesktopJob }) => runDesktopJob(invoke))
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
  window.isSecureContext &&
  ["https:", "http:"].includes(location.protocol) &&
  !window.__TAURI_INTERNALS__ &&
  "serviceWorker" in navigator
) {
  navigator.serviceWorker.register("/sw.js").catch(console.error);
}
