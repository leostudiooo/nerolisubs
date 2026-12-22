import { ref, onMounted } from "vue";
import { repo, updateFor } from "./release.js";
export function useUpdates() {
  const native = window.__TAURI_INTERNALS__;
  const desktop = !!native;
  const current = ref(),
    update = ref(),
    checking = ref(false),
    status = ref("");
  async function check() {
    if (!desktop || checking.value) return;
    checking.value = true;
    try {
      current.value ??= await native.invoke("desktop_info");
      const response = await fetch(
        "https://api.github.com/repos/leostudiooo/nerolisubs/releases/latest",
        {
          signal: AbortSignal.timeout(9000),
          cache: "no-cache",
          referrerPolicy: "no-referrer",
        },
      );
      if (response.status === 404) {
        status.value = "暂无正式版";
        return;
      }
      if (!response.ok) throw Error();
      update.value = updateFor(current.value, await response.json());
      status.value = update.value
        ? "发现新版本 " + update.value.version
        : "已是最新版本";
    } catch {
      status.value = "检查失败，请稍后重试";
    } finally {
      checking.value = false;
    }
  }
  function openGitHub(path = "") {
    if (desktop)
      return native
        .invoke("open_github", { path })
        .catch(() => (status.value = "无法打开浏览器"));
    window.open(repo + path, "_blank", "noopener,noreferrer");
  }
  onMounted(check);
  return { desktop, current, update, check, checking, status, openGitHub };
}
