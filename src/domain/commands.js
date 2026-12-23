const index = { type: "integer", minimum: 0 };
const cue = {
  type: "object",
  required: ["type", "start", "end"],
  properties: {
    type: { enum: ["lyric", "title", "blank"] },
    start: index,
    end: index,
    lines: { type: "array", items: { type: "object" } },
  },
};
const op = (name, properties, required = Object.keys(properties)) => ({
  type: "object",
  properties: { op: { const: name }, ...properties },
  required: ["op", ...required],
  additionalProperties: false,
});
export const timelineOperations = {
  type: "array",
  minItems: 1,
  description: "按顺序执行，时间为整数毫秒，序号从 0 开始。失败时整批不写入。",
  items: {
    oneOf: [
      op("group", { first: index, last: index }),
      op("split", { first: index, last: index }, ["first"]),
      op("shift", { ms: { type: "integer" } }),
      op("insert", { cue }),
      op("replace", { index, cue }),
      op("remove", { index }),
      op("retime", { index, start: index, end: index }),
    ],
  },
};

export const operations = {
  ...timelineOperations,
  items: {
    oneOf: [
      ...timelineOperations.items.oneOf,
      op("draft", { text: { type: "string" } }),
      op("joinDraft", { first: index, last: index }),
      op("splitDraft", { first: index, last: index }, ["first"]),
      op("timeDraft", { index, start: index, end: index }, ["start", "end"]),
      op("undo", {}),
      op("redo", {}),
    ],
  },
};
export function validateAction(action, registry = operations) {
  const spec = registry.items.oneOf.find(
    (s) => s.properties.op.const === action?.op,
  );
  if (
    !spec ||
    spec.required.some((k) => !Object.hasOwn(action, k)) ||
    Object.keys(action).some((k) => !Object.hasOwn(spec.properties, k))
  )
    throw Error("操作或参数无效");
  for (const [key, item] of Object.entries(spec.properties)) {
    if (!Object.hasOwn(action, key)) continue;
    if (
      item.type === "integer" &&
      (!Number.isSafeInteger(action[key]) || action[key] < item.minimum)
    )
      throw Error("无效参数 " + key);
    if (item.type === "string" && typeof action[key] !== "string")
      throw Error("无效参数 " + key);
  }
}
