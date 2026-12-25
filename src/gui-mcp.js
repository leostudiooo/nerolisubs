import Ajv from "ajv";
import { guiTools, GUI_TOOL_PREFIX } from "./domain/gui-tools.js";
export * from "./domain/gui-tools.js";
import { runAgent } from "./domain/agent.js";

const legacyToGui = {
  project: "gui_read_project",
  cues: "gui_read_cues",
  draft: "gui_read_draft",
  quality: "gui_read_quality",
  frame: "gui_read_frame",
  plan: "gui_plan_operations",
  apply: "gui_apply_operations",
};
const guiToLegacy = Object.fromEntries(
  Object.entries(legacyToGui).map(([legacy, gui]) => [gui, legacy]),
);

export function resolveGuiTool(name) {
  const canonical = Object.hasOwn(guiToLegacy, name)
    ? name
    : Object.hasOwn(legacyToGui, name)
      ? legacyToGui[name]
      : null;
  return canonical
    ? {
        canonical,
        legacy: guiToLegacy[canonical],
        definition: guiTools.find((item) => item.name === canonical),
      }
    : null;
}

const validators = new Map();
export function validateGuiToolArgs(name, args) {
  const resolved = resolveGuiTool(name);
  if (!resolved) throw Error("未知 GUI MCP 工具，请查看工具列表");
  if (!validators.has(resolved.canonical)) {
    validators.set(
      resolved.canonical,
      new Ajv({ strict: false }).compile(resolved.definition.inputSchema),
    );
  }
  const validate = validators.get(resolved.canonical);
  if (!validate(args)) throw Error(JSON.stringify(validate.errors.slice(-4)));
}

export async function runGuiTool(
  session,
  context,
  frame,
  name,
  args = {},
  { preserveLegacyErrors = false } = {},
) {
  const resolved = resolveGuiTool(name);
  if (!resolved) throw Error("未知 GUI MCP 工具，请查看工具列表");
  validateGuiToolArgs(resolved.canonical, args);
  const legacyInput = !String(name).startsWith(GUI_TOOL_PREFIX);
  try {
    const value = await runAgent(
      session,
      context,
      frame,
      resolved.legacy,
      args,
    );
    return resolved.legacy === "apply" ? { ...value, source: "mcp" } : value;
  } catch (error) {
    if (
      !legacyInput &&
      !preserveLegacyErrors &&
      error?.code === "STALE_PROJECT"
    ) {
      throw Object.assign(Error(error.message), {
        code: "STALE_GUI_REVISION",
        index: error.index,
        current: error.current,
        cause: error,
      });
    }
    throw error;
  }
}

export const runGuiMcp = runGuiTool;
