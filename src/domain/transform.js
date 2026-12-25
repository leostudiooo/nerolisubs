// One instance per JS realm. Only cues and draft settings cross the boundary.
const url = new URL("./edit.wasm", import.meta.url);
const bytes =
  typeof window !== "undefined"
    ? await (await fetch(url)).arrayBuffer()
    : await (await import("node:fs/promises")).readFile(url);
const { instance } = await WebAssembly.instantiate(bytes);
const { memory, allocate, run, release } = instance.exports;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function transform(
  { cues, editor },
  operations,
  { duration = 0, allowEmpty = false } = {},
) {
  const request = encoder.encode(
    JSON.stringify({
      state: { cues, editor },
      operations,
      duration: Math.round(duration),
      allowEmpty,
    }),
  );
  const ptr = allocate(request.length);
  new Uint8Array(memory.buffer, ptr, request.length).set(request);
  const response = run(ptr, request.length);
  const addr = Number(response >> 32n);
  const len = Number(response & 0xffffffffn);
  try {
    const { value, error } = JSON.parse(
      decoder.decode(new Uint8Array(memory.buffer, addr, len)),
    );
    if (error) {
      const index = /^操作 (\d+)：/.exec(error);
      throw Object.assign(Error(error), {
        code: "INVALID_EDIT",
        index: index ? Number(index[1]) - 1 : undefined,
      });
    }
    return value;
  } finally {
    release(addr, len);
  }
}
