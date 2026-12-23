import { execute } from "./session.js";
export function liveProject({
  id,
  read,
  commit,
  busy = () => false,
  options = () => ({}),
}) {
  let revision = 0,
    writing = false;
  const version = () => ({ id, revision });
  function changed() {
    if (!writing) revision++;
  }
  function snapshot() {
    const { meta = {}, ...rest } = read();
    const { audioBase64, background, ...settings } = meta;
    const { data, ...style } = background || {};
    return {
      ...version(),
      state: JSON.parse(
        JSON.stringify({
          ...rest,
          meta: { ...settings, ...(background && { background: style }) },
        }),
      ),
    };
  }
  function apply({ id: expected, revision: base, operations }, preview = false) {
    if (writing || busy())
      throw Object.assign(Error("工程正在编辑，请稍后重试"), {
        code: "PROJECT_BUSY",
      });
    if (expected !== id || base !== revision)
      throw Object.assign(Error("工程已变化，请重新读取"), {
        code: "STALE_PROJECT",
        current: version(),
      });
    const result = execute(
      read(),
      JSON.parse(JSON.stringify(operations)),
      options(),
    );
    if (preview) return result;
    writing = true;
    try {
      commit(result);
      revision++;
    } finally {
      writing = false;
    }
    return version();
  }
  return { snapshot, apply, changed, version };
}
