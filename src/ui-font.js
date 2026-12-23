import { ref, onMounted, onUnmounted, watch } from "vue";
import { part, lookup } from "./fonts";
import "./ui-font.css";

const key = "nerolisubs.unified-ui";
const added = new Set();
const sheet = document.createElement("style");
sheet.dataset.font = "ui";
document.head.append(sheet);

export function useUiFont(characters) {
  const enabled = ref(false);
  let stop;
  onMounted(() => {
    try {
      enabled.value = localStorage.getItem(key) === "1";
    } catch {}
    stop = watch(
      enabled,
      async (on, _, cleanup) => {
        document.documentElement.toggleAttribute("data-unified-ui", on);
        try {
          localStorage.setItem(key, on ? "1" : "0");
        } catch {}
        if (!on) return;
        let cancelled = false,
          observer,
          stopProject;
        cleanup(() => {
          cancelled = true;
          observer?.disconnect();
          stopProject?.();
        });
        const map = await lookup("ui", 0);
        if (cancelled) return;
        function include(text) {
          for (const ch of text) {
            const row = map.get(ch.codePointAt(0));
            if (!row || added.has(row)) continue;
            added.add(row);
            part(row, "Neroli UI", "100 900")
              .then((css) =>
                sheet.sheet.insertRule(css, sheet.sheet.cssRules.length),
              )
              .catch(() => added.delete(row));
          }
        }
        function scan(node) {
          if (node.nodeType === Node.TEXT_NODE) include(node.data);
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          include(node.textContent);
          for (const el of node.querySelectorAll("[placeholder]"))
            include(el.placeholder || "");
        }
        stopProject = watch(
          characters,
          (runs) => {
            for (const chars of runs.values()) include(chars);
          },
          { immediate: true },
        );
        scan(document.body);
        observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.type === "characterData") scan(record.target);
            else for (const child of record.addedNodes) scan(child);
          }
        });
        observer.observe(document.body, {
          subtree: true,
          characterData: true,
          childList: true,
        });
      },
      { immediate: true },
    );
  });
  onUnmounted(() => stop?.());
  return enabled;
}
