<script setup lang="ts">
/**
 * 诊断页：一眼看出骨架的各部分通不通。
 * 打开时自动 ping 一次识别服务（主进程 → Python → 主进程），也可以手动再测。
 * 带 data-smoke 的元素是给启动验证（app/main/smoke.ts）读的，改名要两边一起改。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { DiagInfo, OcrPingResult, OcrStatus } from '@shared/ipc'
import { eventCount, lastEvent } from '../events'

const info = ref<DiagInfo | null>(null)
const ping = ref<OcrPingResult | null>(null)
const pinging = ref(false)
const loadError = ref<string | null>(null)

const STATE_TEXT: Record<OcrStatus['state'], string> = {
  stopped: '没有运行',
  starting: '正在启动',
  ready: '运行中',
  restarting: '出错了，正在重启',
}

const ocrTone = computed(() => {
  const state = info.value?.ocr.state
  return state === 'ready' ? 'ok' : state === 'stopped' ? 'bad' : 'warn'
})

const lastEventText = computed(() => {
  const last = lastEvent.value
  if (!last) return '还没有收到事件'
  const time = new Date(last.receivedAt).toLocaleTimeString('zh-CN', { hour12: false })
  return `${last.event.type}（${time}，共 ${eventCount.value} 条）`
})

async function refresh() {
  try {
    info.value = await window.gsd.invoke('diag:get')
    loadError.value = null
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e)
  }
}

async function runPing() {
  pinging.value = true
  try {
    ping.value = await window.gsd.invoke('ocr:ping')
  } catch (e) {
    ping.value = { ok: false, ms: 0, error: e instanceof Error ? e.message : String(e) }
  } finally {
    pinging.value = false
    await refresh()
  }
}

onMounted(async () => {
  await refresh()
  await runPing()
})

// —— 验收记录（15 号）：Windows 上人工演示时导出，只有计数和状态，传回去当证据 ——
const NOTES = [
  { id: 'new_machine', text: '新电脑安装' },
  { id: 'notification', text: '系统通知' },
  { id: 'offline', text: '断网' },
  { id: 'netcapture', text: '抓包' },
  { id: 'wrong_key', text: '错误密钥切换' },
  { id: 'ai_import', text: '用 AI 识别' },
  { id: 'full_demo', text: '完整演示' },
  { id: 'retest', text: '锁屏 / 资源管理器 / 全屏复测' },
  { id: 'other', text: '其他' },
] as const
const note = ref<string>('other')
const exporting = ref(false)
const exported = ref<{ ok: boolean; text: string } | null>(null)
async function exportRecord() {
  exporting.value = true
  try {
    const file = await window.gsd.invoke('release:exportRecord', note.value)
    exported.value = { ok: true, text: `已写到 ${file}` }
  } catch (e) {
    exported.value = { ok: false, text: e instanceof Error ? e.message : String(e) }
  } finally {
    exporting.value = false
  }
}
const router = useRouter()
</script>

<template>
  <div>
    <p v-if="loadError" class="card bad" role="alert">读不到主进程的信息：{{ loadError }}</p>

    <template v-if="info">
      <div class="card rise">
        <h3>应用</h3>
        <dl>
          <dt>版本</dt>
          <dd>{{ info.appVersion }}</dd>
          <dt>运行环境</dt>
          <dd>Electron {{ info.electron }} · Chrome {{ info.chrome }} · Node {{ info.node }}</dd>
          <dt>系统</dt>
          <dd>{{ info.platform }}</dd>
          <dt>数据库</dt>
          <dd>已迁移到第 {{ info.dbVersion }} 版</dd>
        </dl>
      </div>

      <div class="card rise">
        <h3>识别服务（Python 子进程）</h3>
        <dl>
          <dt>状态</dt>
          <dd :class="ocrTone">
            <span class="dot" :class="{ live: info.ocr.state === 'ready' }" aria-hidden="true"></span
            >{{ STATE_TEXT[info.ocr.state] }}
          </dd>
          <dt>版本</dt>
          <dd>
            <template v-if="info.ocr.version">{{ info.ocr.version }} · Python {{ info.ocr.python }}</template>
            <template v-else>—</template>
          </dd>
          <dt>重启次数</dt>
          <dd>{{ info.ocr.restarts }}</dd>
          <template v-if="info.ocr.lastError">
            <dt>最近一次出错</dt>
            <dd class="bad">{{ info.ocr.lastError }}</dd>
          </template>
          <dt>互通测试</dt>
          <dd aria-live="polite">
            <span v-if="pinging">正在测…</span>
            <span v-else-if="ping?.ok" class="ok" data-smoke="ping-done">通，来回 {{ ping.ms }} 毫秒</span>
            <span v-else-if="ping" class="bad" data-smoke="ping-done">不通：{{ ping.error }}</span>
            <button class="btn small" type="button" :disabled="pinging" :aria-busy="pinging" @click="runPing">
              再测一次
            </button>
          </dd>
        </dl>
      </div>

      <div class="card rise">
        <h3>事件</h3>
        <dl>
          <dt>最近收到</dt>
          <dd data-smoke="last-event">{{ lastEventText }}</dd>
        </dl>
      </div>

      <div class="card rise">
        <h3>验收记录</h3>
        <p class="role">演示或测试完导出一份：只有版本、计数和状态，没有课程名、任务名、聊天内容和密钥。</p>
        <div class="row">
          <label>
            这次是
            <select v-model="note" data-smoke="record-note">
              <option v-for="n in NOTES" :key="n.id" :value="n.id">{{ n.text }}</option>
            </select>
          </label>
          <button class="btn small" type="button" data-smoke="record-export" :disabled="exporting" :aria-busy="exporting" @click="exportRecord">导出验收记录</button>
          <button class="btn small" type="button" @click="router.push('/welcome')">重新打开首次启动向导</button>
        </div>
        <p v-if="exported" class="mono" :class="exported.ok ? 'ok' : 'bad'" data-smoke="record-done" aria-live="polite">{{ exported.text }}</p>
      </div>

      <div class="card rise">
        <h3>文件位置</h3>
        <dl>
          <dt>数据库</dt>
          <dd class="mono">{{ info.dbPath }}</dd>
          <dt>日志</dt>
          <dd class="mono">{{ info.logDir }}</dd>
        </dl>
      </div>
    </template>
  </div>
</template>

<style scoped>
.role {
  font-size: 13.5px;
  color: var(--ink-2);
  margin-bottom: 8px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.row select {
  margin-left: 6px;
  font: inherit;
}
.row + .mono {
  margin-top: 8px;
}
dl {
  display: grid;
  grid-template-columns: 7.5em minmax(0, 1fr);
  gap: 8px 16px;
  align-items: baseline;
}
dt {
  color: var(--ink-2);
}
dd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}

.ok {
  color: var(--ok);
}
.warn {
  color: var(--warn);
}
.bad {
  color: var(--bad);
}

.dot {
  position: relative;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  margin-right: -4px;
}
/* 运行中：圆点外面一圈一圈往外散，像在呼吸 */
.dot.live::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: currentColor;
  animation: ripple 2.4s var(--ease-out) infinite;
}
@keyframes ripple {
  from {
    opacity: 0.55;
    transform: scale(1);
  }
  70%,
  to {
    opacity: 0;
    transform: scale(3.2);
  }
}

/* 测出结果时，结果那几个字弹一下 */
[data-smoke='ping-done'] {
  display: inline-block;
  animation: pop 0.45s var(--ease-spring);
}
@keyframes pop {
  from {
    opacity: 0;
    transform: scale(0.85);
  }
}
</style>
