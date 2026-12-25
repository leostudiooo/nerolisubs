<script setup>
import { computed, ref } from "vue";
const props = defineProps({ agent: Object });
const copied = ref("");
const prompt = computed(() => {
  const { command, directory, web, mcp } = props.agent.info;
  const server = mcp ?? {
    name: "nerolisubs-gui",
    command,
    args: ["mcp-gui", directory],
  };
  const config = JSON.stringify({
    mcpServers: {
      [server.name || "nerolisubs-gui"]: {
        command: server.command ?? command,
        args: server.args ?? ["mcp-gui", directory],
      },
    },
  });
  const names = {
    project: "gui_read_project",
    cues: "gui_read_cues",
    draft: "gui_read_draft",
    quality: "gui_read_quality",
    frame: "gui_read_frame",
    plan: "gui_plan_operations",
    apply: "gui_apply_operations",
  };
  const intro = web
    ? ["请使用当前 NeroliSubs 标签页注册的 WebMCP 工具。"]
    : [
        "请通过 GUI MCP 连接我当前打开的 NeroliSubs 桌面窗口。仅本次会话使用这个 stdio MCP 配置。",
        config,
        "GUI MCP 只操作当前 GUI Session，不实现文件 MCP，不直接读写或保存工程文件。若无法动态连接 MCP，直接执行同一 command，参数依次为 live、上述目录、工具名、可选的 JSON 参数字符串。省略工具名可列出工具和参数。",
      ];
  const staleCode = "STALE_GUI_REVISION";
  return [
    ...intro,
    `先调用 ${names.project} 并报告版本、时长和字幕数，等我下达编辑任务。使用 ${names.cues}、${names.draft}、${names.quality} 和 ${names.frame} 了解工程。时间用毫秒，索引从 0 开始。`,
    `编辑前带 id、revision、operations 调用 ${names.plan}，检查差异后用相同参数调用 ${names.apply}。遇到 ${staleCode} 请重读并重新确认目标，PROJECT_BUSY 请稍后重试。GUI MCP 成功提交会进入桌面 GUI 的一次撤销记录并标记未保存；失败不改变工程、历史或已保存状态。不要直接改磁盘文件。`,
  ].join("\n");
});
async function copy() {
  try {
    await navigator.clipboard.writeText(prompt.value);
    copied.value = "已复制";
  } catch {
    copied.value = "请手动复制上方内容";
  }
}
</script>
<template>
  <p v-if="agent.web">
    开启后，浏览器 Agent 可通过 WebMCP
    读取和编辑当前工程，包括未保存的内容。刷新或关闭标签页后连接失效。
  </p>
  <p v-else>
    开启后，本机 Agent 可通过 GUI MCP 读取和编辑此窗口的未保存工程。GUI MCP
    只转发到当前 GUI Session，不直接保存工程；关闭连接后配置失效。
  </p>
  <v-btn
    :loading="agent.pending"
    variant="tonal"
    @click="
      copied = '';
      agent.toggle();
    "
    >{{
      agent.info ? "关闭连接" : agent.web ? "开启 WebMCP" : "开启 GUI MCP"
    }}</v-btn
  >
  <small role="status">{{
    agent.status || (agent.info ? "已开启，等待调用" : "已关闭")
  }}</small>
  <template v-if="agent.info">
    <textarea
      readonly
      :value="prompt"
      rows="7"
      aria-label="Agent 连接提示词"
      @focus="$event.target.select()"
    />
    <v-btn color="primary" @click="copy">{{ copied || "复制给 Agent" }}</v-btn>
  </template>
</template>
<style scoped>
textarea {
  width: 100%;
  padding: 12px;
  border-radius: 8px;
  border: 1px solid currentColor;
  font: inherit;
  font-size: 13px;
  resize: vertical;
  user-select: text;
}
</style>
