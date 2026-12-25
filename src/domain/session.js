import { transform } from "./transform.js";
export function checkpoint(past, future, state) {
  const { background, ...meta } = state.meta || {};
  past.push({ background, json: JSON.stringify({ ...state, meta }) });
  if (past.length > 80) past.shift();
  future.length = 0;
}
export function restore(from, to, state) {
  if (!from.length) throw Error("没有可恢复的编辑");
  checkpoint(to, [], state);
  const { background, json } = from.pop();
  const result = JSON.parse(json);
  if (background) result.meta.background = background;
  return result;
}
export function execute(state, batch, options) {
  return { ...state, ...transform(state, batch, options) };
}
