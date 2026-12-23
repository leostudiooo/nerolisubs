import Ajv from "ajv";
import { agentTools } from "./agent.js";
const validators = new Map();
export function validateAgentArgs(name, args) {
  const tool = agentTools.find((t) => t.name === name);
  if (!tool) throw Error("未知工具，请查看 live 工具列表");
  if (!validators.has(name))
    validators.set(name, new Ajv({ strict: false }).compile(tool.inputSchema));
  const validate = validators.get(name);
  if (!validate(args)) throw Error(JSON.stringify(validate.errors.slice(-4)));
}
