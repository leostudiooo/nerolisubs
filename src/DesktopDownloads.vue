<script setup>
import { onMounted, ref } from "vue";
import { installers, latestRelease, repo } from "./release.js";
const platforms = { macos: "macOS", windows: "Windows", linux: "Linux · DEB" };
const packages = ref([]);
const status = ref("正在获取最新版本…");
onMounted(async () => {
  try {
    const release = await latestRelease();
    packages.value = installers(release);
    status.value = packages.value.length
      ? "NeroliSubs " + packages.value[0].version
      : release
        ? "当前版本暂无可用安装包"
        : "桌面版尚未发布";
  } catch {
    status.value = "暂时无法获取版本信息，请前往 GitHub 查看";
  }
});
</script>
<template>
  <p role="status">{{ status }}</p>
  <template v-for="(label, os) in platforms" :key="os">
    <div class="platform" v-if="packages.some((a) => a.os === os)">
      <span>{{ label }}</span>
      <v-btn
        v-for="item in packages.filter((a) => a.os === os)"
        :key="item.arch"
        :href="repo + item.path"
        rel="noopener noreferrer"
        target="_blank"
        :aria-label="label + ' ' + item.arch"
        size="small"
        variant="tonal"
      >
        {{
          os === "macos"
            ? item.arch === "aarch64"
              ? "Apple 芯片"
              : "Intel"
            : item.arch === "aarch64"
              ? "ARM64"
              : "x64"
        }}
      </v-btn>
    </div>
  </template>
  <v-btn
    color="primary"
    :href="repo + '/releases'"
    target="_blank"
    rel="noopener noreferrer"
    >GitHub Releases ↗</v-btn
  >
</template>
<style scoped>
.platform {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.platform span {
  margin-right: auto;
}
</style>
