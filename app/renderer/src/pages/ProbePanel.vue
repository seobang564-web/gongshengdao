<script setup lang="ts">
/**
 * 桌面层实机验证的面板（12 号分支，ADR-008 清单）：一步步说要做什么，用户做完点按钮。
 * 逻辑全在主进程 app/main/desktop/probe.ts，这里只显示进度、传按钮。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ProbeAnswer, ProbeStatus, ProbeView } from '@shared/desktop'

const view = ref<ProbeView | null>(null)
const current = computed(() => view.value?.steps.find((s) => s.status === 'wait' || s.status === 'running') ?? null)
const ICON: Record<ProbeStatus, string> = { pending: '·', running: '…', wait: '→', pass: '✓', fail: '✗', skip: '–' }
const passed = computed(() => view.value?.steps.filter((s) => s.status === 'pass').length ?? 0)

let off: (() => void) | undefined
onMounted(async () => {
  off = window.gsd.onDesktop((e) => {
    if (e.kind === 'probe') view.value = e.view
  })
  view.value = await window.gsd.invoke('probe:get')
})
onBeforeUnmount(() => off?.())

function answer(a: ProbeAnswer) {
  if (current.value) void window.gsd.invoke('probe:answer', current.value.id, a)
}
</script>

<template>
  <div class="panel">
    <h1>桌面层验证</h1>
    <p class="sub">按顺序来，每一步做完点按钮。面板会一直在最前面；截图时它会自己藏一下。</p>

    <section v-if="current" class="now" aria-live="polite">
      <h2>{{ current.title }}</h2>
      <p v-if="current.status === 'running'" class="todo">正在检查…</p>
      <p v-else class="todo">{{ current.todo }}</p>
      <div v-if="current.status === 'wait'" class="actions">
        <template v-if="current.ask === 'yesno'">
          <button type="button" class="btn leaf" @click="answer('yes')">是</button>
          <button type="button" class="btn" @click="answer('no')">不是</button>
        </template>
        <template v-else>
          <button type="button" class="btn leaf" @click="answer('done')">做完了</button>
          <button type="button" class="btn" @click="answer('skip')">跳过</button>
        </template>
      </div>
    </section>
    <section v-else-if="view?.finished" class="now done">
      <h2>完成了：{{ passed }} / {{ view.steps.length }} 项通过</h2>
      <p class="todo">结果在 {{ view.outDir }}（已经打开）。把这个文件夹压缩成 zip 发回 Mac 就行，然后可以关掉这个窗口。</p>
    </section>

    <ol class="steps">
      <li v-for="s in view?.steps ?? []" :key="s.id" :class="s.status">
        <span class="mark" aria-hidden="true">{{ ICON[s.status] }}</span>
        <span class="t">
          <b>{{ s.item ? `${s.item}. ` : '' }}{{ s.title }}</b>
          <small v-if="s.detail">{{ s.detail }}</small>
        </span>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.panel {
  height: 100%;
  overflow: auto;
  padding: 20px 20px 24px;
  background: var(--bg);
  display: grid;
  gap: 14px;
  align-content: start;
}
h1 {
  font-size: 20px;
}
.sub {
  color: var(--ink-2);
  font-size: 13px;
}
.now {
  border: 1px solid var(--line-strong);
  border-radius: 14px;
  padding: 14px 16px;
  background: var(--leaf);
  display: grid;
  gap: 10px;
}
.now h2 {
  font-size: 16px;
}
.todo {
  white-space: pre-line;
  line-height: 1.6;
}
.actions {
  display: flex;
  gap: 10px;
}
.steps {
  list-style: none;
  display: grid;
  gap: 8px;
}
.steps li {
  display: grid;
  grid-template-columns: 20px 1fr;
  gap: 6px;
  font-size: 13px;
}
.steps small {
  display: block;
  color: var(--ink-2);
  margin-top: 2px;
}
.mark {
  text-align: center;
  font-weight: 700;
}
.pass .mark {
  color: var(--leaf-ink, #3d6a2f);
}
.fail .mark,
.fail b {
  color: #b2442f;
}
.pending {
  color: var(--ink-3);
}
</style>
