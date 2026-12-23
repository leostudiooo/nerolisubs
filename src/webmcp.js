import { agentTools } from "./domain/agent.js";
import { validateAgentArgs } from "./domain/validate-agent.js";

export async function registerTools(model, signal, dispatch) {
  // An async registration can finish after an earlier one fails. The owner
  // aborts this shared signal on failure, disconnect or page exit.
  let ready = false;
  for (const { name, description, inputSchema, annotations } of agentTools) {
    signal.throwIfAborted();
    await model.registerTool(
      {
        name,
        description,
        inputSchema,
        annotations: {
          readOnlyHint: annotations.readOnlyHint,
          untrustedContentHint: true,
        },
        async execute(args = {}, client) {
          signal.throwIfAborted();
          client?.signal?.throwIfAborted();
          if (!ready) throw Error("工具注册中");
          validateAgentArgs(name, args);
          const { value, error } = await dispatch(name, args);
          signal.throwIfAborted();
          client?.signal?.throwIfAborted();
          if (error) return { isError: true, error };
          if (!value.png) return value;
          const { png, ...result } = value;
          return {
            structuredContent: result,
            content: [{ type: "image", mimeType: "image/png", data: png }],
          };
        },
      },
      { signal },
    );
  }
  ready = true;
}
