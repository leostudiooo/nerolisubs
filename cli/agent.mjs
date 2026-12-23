import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import Ajv from "ajv";
import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { agentTools } from "../src/domain/agent.js";

const validators = new Map();
export async function request(directory, name, args = {}) {
  const tool = agentTools.find((t) => t.name === name);
  if (!tool) throw Error("未知工具，请查看 live 工具列表");
  if (!validators.has(name))
    validators.set(name, new Ajv({ strict: false }).compile(tool.inputSchema));
  const validate = validators.get(name);
  if (!validate(args)) throw Error(JSON.stringify(validate.errors.slice(-4)));
  const base = join(directory, randomUUID().replaceAll("-", ""));
  const expires = Date.now() + 30000;
  const data = JSON.stringify({ name, args, expires });
  if (Buffer.byteLength(data) > 1048576)
    throw Error("请求超过 1 MiB，请分批操作");
  try {
    await writeFile(base + ".part", data, { flag: "wx", mode: 0o600 });
    await rename(base + ".part", base + ".req");
    while (Date.now() < expires) {
      await delay(80);
      try {
        const result = JSON.parse(await readFile(base + ".res", "utf8"));
        if (result.error)
          throw Object.assign(Error(result.error.message), {
            detail: result.error,
          });
        return result.value;
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
        await stat(directory);
      }
    }
    throw Error("等待超时，请重读 project 核对版本后再操作");
  } catch (e) {
    if (e.code === "ENOENT")
      throw Error("连接已关闭，请从桌面帮助重新复制配置");
    throw e;
  } finally {
    await Promise.allSettled(
      [".part", ".req", ".res"].map((ext) => unlink(base + ext)),
    );
  }
}
export async function agentCommand(command, directory, name, rest) {
  if (!directory || rest.length > 1 || (command === "mcp" && name))
    throw Error("用法见 help " + command);
  if (command === "live") {
    try {
      console.log(
        JSON.stringify(
          name
            ? await request(directory, name, JSON.parse(rest[0] ?? "{}"))
            : agentTools,
        ),
      );
    } catch (e) {
      console.error(JSON.stringify(e.detail ?? { message: e.message }));
      process.exitCode = 1;
    }
    return;
  }
  const server = new Server(
    { name: "nerolisubs", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: agentTools,
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const { png, ...result } = await request(
        directory,
        params.name,
        params.arguments,
      );
      const content = [{ type: "text", text: JSON.stringify(result) }];
      if (png)
        content.push({ type: "image", mimeType: "image/png", data: png });
      return { content, structuredContent: result };
    } catch (e) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify(e.detail ?? { message: e.message }),
          },
        ],
      };
    }
  });
  await server.connect(new StdioServerTransport());
}
