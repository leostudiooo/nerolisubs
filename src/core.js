function splitCue(c) {
  const { members, lines, id, ...rest } = c;
  if (
    !Array.isArray(members) ||
    members.reduce((n, m) => n + m.count, 0) !== lines.length
  )
    return lines.map((line, i) => ({
      ...rest,
      ...(i === 0 ? { id } : {}),
      lines: [line],
    }));
  let pos = 0;
  return members.map(({ count, from, to, ...original }) => {
    const start = c.start + Math.round(from * (c.end - c.start));
    return {
      ...original,
      start: Math.min(start, c.end - 1),
      end: Math.max(
        Math.min(start + 1, c.end),
        c.start + Math.round(to * (c.end - c.start)),
      ),
      lines: lines.slice(pos, (pos += count)),
    };
  });
}

export function timelineEdit(cues, { op, first, last = first, ms }) {
  if (op === "shift") {
    if (!Number.isSafeInteger(ms) || cues.some((c) => c.start + ms < 0))
      throw Error("无效时间偏移");
    return {
      cues: cues.map((c) => ({ ...c, start: c.start + ms, end: c.end + ms })),
    };
  }
  if (
    !["group", "split"].includes(op) ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    last >= cues.length ||
    first > last ||
    (op === "group" && first === last)
  )
    throw Error("请选择连续歌词");
  const list = cues.slice(first, last + 1);
  if (list.some((c) => c.type !== "lyric")) throw Error("只能对普通字幕分组");
  const split = op === "split";
  let replacements;
  if (split)
    replacements = list.flatMap((c) =>
      c.members || c.lines.length > 1 ? splitCue(c) : { ...c },
    );
  else {
    const start = list[0].start,
      end = Math.max(...list.map((c) => c.end));
    const parts = list.flatMap((c) => (c.members ? splitCue(c) : [c]));
    const members = parts.map(
      ({ lines, start: a, end: b, openEnd, lrcUntil, ...info }) => ({
        ...info,
        count: lines.length,
        from: (a - start) / (end - start),
        to: (b - start) / (end - start),
      }),
    );
    replacements = [
      {
        type: "lyric",
        start,
        end,
        lines: parts.flatMap((c) => c.lines),
        members,
      },
    ];
  }

  return {
    cues: [
      ...cues.slice(0, first),
      ...replacements,
      ...cues.slice(last + 1),
    ].sort((a, b) => a.start - b.start),
    replacements,
  };
}
export function workingReport(plan) {
  const manual = plan.items.some((i) => i.level === 2);
  return {
    ...plan,
    level: manual ? 2 : 0,
    status: manual ? "仍需人工处理" : "已修复",
    fixed: true,
    items: plan.items.filter((i) => i.level !== 1),
  };
}

// Transport-independent commands. All offsets are milliseconds; indices are zero-based.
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
export const operations = {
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
export function applyEdits(input, batch) {
  if (!Array.isArray(batch) || !batch.length) throw Error("请提供非空操作数组");
  let cues = input.slice(),
    replacements = [];
  for (const [i, action] of batch.entries()) {
    try {
      const spec = operations.items.oneOf.find(
        (s) => s.properties.op.const === action?.op,
      );
      if (
        !spec ||
        spec.required.some((k) => !Object.hasOwn(action, k)) ||
        Object.keys(action).some((k) => !Object.hasOwn(spec.properties, k))
      )
        throw Error("操作或参数无效");
      for (const [key, item] of Object.entries(spec.properties)) {
        if (
          item.type === "integer" &&
          Object.hasOwn(action, key) &&
          (!Number.isSafeInteger(action[key]) || action[key] < item.minimum)
        )
          throw Error("无效参数 " + key);
      }
      const { op, index, start, end, cue } = action;
      if (["group", "split", "shift"].includes(op)) {
        const result = timelineEdit(cues, action);
        cues = result.cues;
        replacements = result.replacements || [];
        continue;
      }
      if (op !== "insert" && !cues[index]) throw Error("字幕序号越界");
      if (op === "remove") {
        cues.splice(index, 1);
        replacements = [];
        continue;
      }
      const next = op === "retime" ? { ...cues[index], start, end } : cue;
      if (
        !next ||
        !["title", "blank", "lyric"].includes(next.type) ||
        !Number.isSafeInteger(next.start) ||
        !Number.isSafeInteger(next.end) ||
        next.start < 0 ||
        next.end <= next.start
      )
        throw Error("无效字幕或时间");
      if (
        next.type === "lyric" &&
        (!Array.isArray(next.lines) ||
          !next.lines.length ||
          next.lines.some((line) => !line || typeof line !== "object"))
      )
        throw Error("缺少歌词");
      if (op === "insert") cues.push(next);
      else cues[index] = next;
      replacements = [next];
      cues.sort((a, b) => a.start - b.start);
    } catch (error) {
      throw Error("操作 " + (i + 1) + " · " + error.message);
    }
  }
  return { cues, replacements };
}
