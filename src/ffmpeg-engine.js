const path = "/npm/@ffmpeg/core@0.13.0/dist/esm/ffmpeg-core.wasm";
const mirror = "https://cdn.jsdmirror.com" + path;
const fallback = "https://cdn.jsdelivr.net" + path;
const digest =
  "835a6df221f059011db44c2d3a77bdfc3028518e505e9deb05c380ccc6fd5996";
let engine;

async function verified(response) {
  if (!response?.ok) throw Error("FFmpeg WASM 下载失败");
  const bytes = await response.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  if (
    Array.from(new Uint8Array(hash), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("") !== digest
  )
    throw Error("FFmpeg WASM 校验失败");
  return new Blob([bytes], { type: "application/wasm" });
}

async function bundled(signal) {
  const response = await fetch("/qc-0.13.0.wasm.bin", { signal });
  if (!response.ok) throw Error("无法加载内置 FFmpeg");
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  const raw = new Response(stream);
  return globalThis.crypto?.subtle ? verified(raw) : raw.blob();
}

export async function loadEngine(signal) {
  signal.throwIfAborted();
  if (engine) return engine;
  if (globalThis.__TAURI_INTERNALS__) {
    try {
      return (engine = await bundled(signal));
    } catch (error) {
      signal.throwIfAborted();
      if (!globalThis.crypto?.subtle || !AbortSignal.any) throw error;
    }
  }
  if (!globalThis.crypto?.subtle || !AbortSignal.any) return bundled(signal);
  const cache = await globalThis.caches?.open("qc-engine").catch(() => null);
  const cached = await cache?.match(mirror).catch(() => null);
  if (cached) {
    const blob = await verified(cached).catch(() => null);
    if (blob) return (engine = blob);
  }
  // Let the bundled copy compete if the mirror stalls.
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  let timer;
  try {
    const download = (url) =>
      fetch(url, {
        signal: AbortSignal.any([combined, AbortSignal.timeout(30000)]),
        referrerPolicy: "no-referrer",
        credentials: "omit",
      }).then(verified);
    const remote = download(mirror);
    const local = new Promise((resolve) => {
      timer = setTimeout(resolve, 2000);
      remote.catch(() => resolve());
    })
      .then(() => bundled(combined))
      .catch(() => {
        combined.throwIfAborted();
        return download(fallback);
      });
    const blob = await Promise.any([remote, local]);
    signal.throwIfAborted();
    engine = blob;
    cache?.put(mirror, new Response(blob)).catch(() => {});
    return blob;
  } catch (error) {
    signal.throwIfAborted();
    throw Error("无法加载 FFmpeg，请检查网络后重试", { cause: error });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
