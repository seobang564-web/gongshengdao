<script setup lang="ts">
/**
 * 设置 → 资源目录（13 号分支）：岛屿、教室、木屋三个场景的成品视频各在哪个文件夹。
 * 视频不随安装包分发、不进仓库；没设时按默认位置找（Windows D:\gsd_*\output\video，Mac ~/Desktop/共生岛/视频/<场景>）。
 * 每个场景显示：用的是哪个目录、来自哪里（设置 / 环境变量 / 默认）、读到了哪几份清单、缺了哪些文件。
 */
import { onMounted, ref } from 'vue'
import { SCENE_TEXT, type MediaDirStatus, type SceneId } from '@shared/player'

const list = ref<MediaDirStatus[]>([])
const busy = ref<SceneId | null>(null)
const error = ref('')
const SOURCE_TEXT = { setting: '你选的', env: '环境变量 GSD_MEDIA_DIR', default: '默认位置' } as const
const VARIANT_TEXT: Record<string, string> = { morning: '早', noon: '午', night: '夜', classroom: '教室', cabin: '木屋' }

async function load() {
  try {
    list.value = await window.gsd.invoke('media:status')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}
async function choose(scene: SceneId) {
  busy.value = scene
  try {
    list.value = await window.gsd.invoke('media:choose', scene)
  } finally {
    busy.value = null
  }
}
async function reset(scene: SceneId) {
  busy.value = scene
  try {
    list.value = await window.gsd.invoke('media:reset', scene)
  } finally {
    busy.value = null
  }
}
onMounted(load)
</script>

<template>
  <div class="media-page">
    <section class="card rise">
      <h3>视频放在哪</h3>
      <p class="role">桌面上的岛屿、教室、木屋都是播放预渲染的视频。视频很大，不放进安装包：把渲染好的 <code>output\video</code> 文件夹选在这里。改了马上生效。</p>
      <p v-if="error" class="msg bad">{{ error }}</p>
    </section>
    <section v-for="s in list" :key="s.scene" class="card rise scene" :data-smoke="`media-${s.scene}`">
      <header>
        <h3>{{ SCENE_TEXT[s.scene] }}</h3>
        <span class="badge" :class="s.ok ? 'ok' : 'bad'">{{ s.ok ? '能播' : '找不到' }}</span>
      </header>
      <p class="dir">{{ s.dir ?? '没有找到目录' }}</p>
      <p v-if="s.source" class="where">{{ SOURCE_TEXT[s.source] }}<template v-if="s.variants.length"> · 清单：{{ s.variants.map((v) => VARIANT_TEXT[v] ?? v).join('、') }}</template></p>
      <p v-for="p in s.problems" :key="p" class="msg bad">{{ p }}</p>
      <p v-if="s.missing.length" class="msg warn">缺 {{ s.missing.length }} 个文件（这些片段不播）：{{ s.missing.slice(0, 6).join('、') }}<template v-if="s.missing.length > 6"> 等</template></p>
      <div class="actions">
        <button type="button" class="btn" :disabled="busy !== null" @click="choose(s.scene)">选择文件夹…</button>
        <button v-if="s.source === 'setting'" type="button" class="btn" :disabled="busy !== null" @click="reset(s.scene)">恢复默认</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.media-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
h3 {
  font-size: 18px;
  font-weight: 800;
}
.role {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--ink-2);
}
.scene header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.badge {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 99px;
  border: 1px solid currentColor;
}
.badge.ok,
.msg.ok {
  color: var(--ok);
}
.badge.bad,
.msg.bad {
  color: var(--bad);
}
.msg.warn {
  color: var(--warn);
}
.dir {
  margin-top: 8px;
  font-family: var(--mono);
  font-size: 13px;
  word-break: break-all;
}
.where {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ink-3);
}
.msg {
  margin-top: 6px;
  font-size: 13px;
}
.actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
</style>
