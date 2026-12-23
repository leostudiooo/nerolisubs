import { reactive } from "vue";

export function createFontDownload(manifests, store) {
  const state = reactive({ status: "idle", total: 0, done: 0, failed: 0 });
  let pending = [],
    stopping = false;
  async function start() {
    if (state.status === "running") return;
    stopping = false;
    state.status = "running";
    try {
      if (!pending.length) {
        const files = new Map();
        for (const rows of await manifests()) {
          for (const [path, key] of rows) files.set(key, path);
        }
        pending = [...files];
        state.total = pending.length;
        state.done = 0;
      }
      state.failed = 0;
      const failed = [];
      let consecutiveErrors = 0;
      async function worker() {
        while (pending.length && !stopping) {
          const entry = pending.pop();
          try {
            await store(...entry);
            state.done++;
            consecutiveErrors = 0;
          } catch {
            failed.push(entry);
            state.failed++;
            // Don't walk thousands of URLs during a network or disk outage.
            if (++consecutiveErrors >= 8) stopping = true;
          }
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker));
      pending.push(...failed);
      state.status = !pending.length
        ? "complete"
        : failed.length
          ? "error"
          : "paused";
    } catch {
      state.status = "error";
    }
  }
  function pause() {
    stopping = true;
  }
  return { state, start, pause };
}
