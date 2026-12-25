import { help } from "../cli/help.mjs";
import { guiTools } from "../src/domain/gui-tools.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

function capture(topic, json) {
  const log = console.log;
  let value;
  try {
    console.log = (x) => (value = x);
    help(topic, json);
  } finally {
    console.log = log;
  }
  return json ? JSON.parse(value) : value;
}
const docs = capture(undefined, true);
const agentTools = structuredClone(guiTools);
docs.operations.items.oneOf = docs.operations.items.oneOf.filter(
  (x) => !["undo", "redo"].includes(x.properties.op.const),
);
docs.commands["mcp-file"] = ["mcp-file", "离线处理文件，使用 file_* 工具"];
docs.commands["mcp-gui"] = [
  "mcp-gui SESSION",
  "连接桌面会话目录，使用 gui_* 工具",
];
docs.commands.live = [
  "live SESSION [TOOL] [JSON]",
  "先用 gui_read_project 获取版本",
];
const text = {};
for (const key of ["", ...Object.keys(docs.commands)]) {
  const commands = key ? [docs.commands[key]] : Object.values(docs.commands);
  text[key] = [
    "NeroliSubs",
    ...commands.map((c) => "  nerolisubs " + c.join("  ")),
    ...capture(undefined, false).split("\n\n").slice(1),
  ].join("\n");
}
writeFileSync(
  join(process.env.OUT_DIR, "metadata.json"),
  JSON.stringify({ docs, text, agentTools }),
);
