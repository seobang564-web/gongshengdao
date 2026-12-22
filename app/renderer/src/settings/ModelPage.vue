<script setup lang="ts">
/**
 * 设置 → 模型密钥（9 号分支）。
 * 密钥只进不出：填了点保存就交给主进程用 safeStorage 加密存在这台电脑上，输入框马上清空；
 * 页面以后只知道「已设置 / 未设置」，拿不回密钥的任何一部分。
 * DeepSeek 是主模型，通义千问是备用（另管课表 AI 核验）。「高级」里能改模型名和接口地址。
 * 开发版多一个「首字耗时测试」（SPEC-AI-4，50 次，结果写进仓库 evidence/chat/latency.json）。
 * 10 号：开发版再多一个「工具调用话术测试」（SPEC-AI-1 / SC-5 / AI-2，结果写 evidence/chat_tools/real_run.json）。
 */
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import { PROVIDERS, PROVIDER_NAMES, type LatencyReport, type ModelConfig, type ModelConfigView, type ModelTestResult, type ProviderId, type ToolcheckReport } from '@shared/chat'
import { errorText } from '../timetable'

const view = ref<ModelConfigView | null>(null)
const error = ref<string | null>(null)
const input = reactive<Record<ProviderId, string>>({ deepseek: '', qwen: '' })
const busy = reactive<Record<ProviderId, boolean>>({ deepseek: false, qwen: false })
const tests = reactive<Partial<Record<ProviderId, ModelTestResult | 'running'>>>({})
const saved = ref<string | null>(null)
const draft = ref<ModelConfig | null>(null)

const ROLE: Record<ProviderId, string> = { deepseek: '主模型：聊天先用它', qwen: '备用模型：DeepSeek 不可用时接替；也负责课表 AI 核验（VL）' }
const WHERE: Record<ProviderId, string> = { deepseek: 'DeepSeek 开放平台（platform.deepseek.com）', qwen: '阿里云百炼控制台（bailian.console.aliyun.com）' }

onMounted(async () => {
  try {
    set(await window.gsd.invoke('model:getConfig'))
  } catch (e) {
    error.value = errorText(e)
  }
})

function set(v: ModelConfigView) {
  view.value = v
  draft.value = JSON.parse(JSON.stringify(v.config))
}

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  error.value = null
  try {
    return await fn()
  } catch (e) {
    error.value = errorText(e)
    return undefined
  }
}

async function saveKey(p: ProviderId) {
  const key = input[p]
  if (!key.trim()) return
  busy[p] = true
  const v = await run(() => window.gsd.invoke('model:setKey', p, key))
  busy[p] = false
  // 不管成不成功都清掉，密钥不在页面里多留
  input[p] = ''
  if (v) {
    set(v)
    delete tests[p]
    flash(`${PROVIDER_NAMES[p]}的密钥已加密保存`)
  }
}

async function clearKey(p: ProviderId) {
  if (!confirm(`清除${PROVIDER_NAMES[p]}的密钥？清除后要重新填才能用。`)) return
  const v = await run(() => window.gsd.invoke('model:clearKey', p))
  if (v) {
    set(v)
    delete tests[p]
  }
}

async function test(p: ProviderId) {
  tests[p] = 'running'
  const r = await run(() => window.gsd.invoke('model:test', p))
  if (r) tests[p] = r
  else delete tests[p]
}

async function saveConfig() {
  if (!draft.value) return
  const had = view.value?.hasKey
  // 地址换到别的服务器时，主进程会先弹系统对话框问一遍，取消了这里收到的是错误
  const v = await run(() => window.gsd.invoke('model:setConfig', draft.value!))
  if (v) {
    set(v)
    // 密钥只发给填它时的那个服务器：地址换了，那一家就变回「未设置」
    const refill = PROVIDERS.filter((p) => had?.[p] && !v.hasKey[p]).map((p) => PROVIDER_NAMES[p])
    flash(refill.length ? `模型设置已保存。${refill.join('、')}的地址换了，要重新填密钥` : '模型设置已保存')
  }
}
function resetConfig() {
  if (view.value) draft.value = JSON.parse(JSON.stringify(view.value.defaults))
}

let flashTimer: ReturnType<typeof setTimeout> | undefined
function flash(text: string) {
  saved.value = text
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => (saved.value = null), 3000)
}

// —— 首字耗时测试（只有开发版） ——
const latency = ref<LatencyReport | null>(null)
const progress = ref<{ done: number; total: number } | null>(null)
let off: (() => void) | null = null
onMounted(() => {
  off = window.gsd.onChatStream((e) => {
    if (e.kind === 'latency') progress.value = { done: e.done, total: e.total }
    if (e.kind === 'toolcheck') tcProgress.value = { done: e.done, total: e.total }
  })
})
onUnmounted(() => off?.())
async function runLatency() {
  if (!confirm('连续发 50 次短对话（不写进聊天记录），会花一点点模型费用（几分钱），大约 2–5 分钟。开始吗？')) return
  latency.value = null
  progress.value = { done: 0, total: 50 }
  const r = await run(() => window.gsd.invoke('model:latency'))
  progress.value = null
  if (r) latency.value = r
}
const ms = (n: number | null) => (n === null ? '—' : `${(n / 1000).toFixed(2)} 秒`)

// —— 工具调用话术测试（10 号，只有开发版） ——
const toolcheck = ref<ToolcheckReport | null>(null)
const tcProgress = ref<{ done: number; total: number } | null>(null)
async function runToolcheck() {
  if (!confirm('用真模型跑 45 句工具调用话术（每句在临时的测试库里，不碰你的课表、任务和聊天记录），会花一点模型费用，大约 5–10 分钟。开始吗？')) return
  toolcheck.value = null
  tcProgress.value = { done: 0, total: 45 }
  const r = await run(() => window.gsd.invoke('model:toolcheck'))
  tcProgress.value = null
  if (r) toolcheck.value = r
}
</script>

<template>
  <div class="model-page">
    <p v-if="error" class="msg bad" role="alert">{{ error }}</p>
    <p v-if="saved" class="msg ok" role="status">{{ saved }}</p>
    <p v-if="view && !view.encryption" class="msg bad">这台电脑上不能加密保存密钥（系统钥匙串不可用），所以不能保存。</p>

    <template v-if="view">
      <section v-for="p in PROVIDERS" :key="p" class="card rise provider" :data-smoke="`model-${p}`">
        <header>
          <h3>{{ PROVIDER_NAMES[p] }}</h3>
          <span class="chip" :class="{ on: view.hasKey[p] }" :data-smoke="`model-${p}-state`">{{ view.hasKey[p] ? '已设置' : '未设置' }}</span>
          <span class="spacer"></span>
          <span class="model-name">{{ p === 'qwen' ? `${view.config.qwen.model} / ${view.config.qwen.vlModel}` : view.config.deepseek.model }}</span>
        </header>
        <p class="role">{{ ROLE[p] }}</p>
        <form class="key-row" @submit.prevent="saveKey(p)">
          <input
            v-model="input[p]"
            type="password"
            autocomplete="off"
            spellcheck="false"
            :placeholder="view.hasKey[p] ? '填新的密钥会替换掉旧的' : '粘贴 API 密钥'"
            :aria-label="`${PROVIDER_NAMES[p]} 的 API 密钥`"
            :disabled="!view.encryption"
          />
          <button type="submit" class="btn leaf" :disabled="!input[p].trim() || busy[p] || !view.encryption">保存</button>
          <button type="button" class="btn" :disabled="!view.hasKey[p]" @click="clearKey(p)">清除</button>
          <button type="button" class="btn" :disabled="!view.hasKey[p] || tests[p] === 'running'" @click="test(p)">
            {{ tests[p] === 'running' ? '测试中…' : '测试连接' }}
          </button>
        </form>
        <p v-if="tests[p] && tests[p] !== 'running'" class="test" :class="{ bad: !(tests[p] as ModelTestResult).ok }">
          <template v-if="(tests[p] as ModelTestResult).ok">
            连接正常（{{ (tests[p] as ModelTestResult).model }}），首字 {{ ms((tests[p] as ModelTestResult).firstTokenMs) }}
          </template>
          <template v-else>没连上：{{ (tests[p] as ModelTestResult).error }}</template>
        </p>
        <p class="where">密钥在{{ WHERE[p] }}申请。</p>
      </section>

      <p class="note">密钥只加密存在这台电脑上，不会显示出来，也不会写进日志。聊天时发给模型的只有这次要用的文字（最近 20 轮对话、今天的日程），聊天记录不上传。</p>

      <details v-if="draft" class="card advanced">
        <summary>高级：模型名和接口地址</summary>
        <p class="role">模型改名了、或者百炼控制台给的是专属地址时改这里。接口要兼容 OpenAI 格式，地址用 https。</p>
        <p class="role">把地址换到别的服务器时，系统会弹出对话框让你再确认一次；已保存的密钥只发给原来的地址，新地址要重新填密钥。</p>
        <div class="grid">
          <label>DeepSeek 地址<input v-model="draft.deepseek.baseUrl" type="url" spellcheck="false" /></label>
          <label>DeepSeek 模型<input v-model="draft.deepseek.model" spellcheck="false" /></label>
          <label>通义千问地址<input v-model="draft.qwen.baseUrl" type="url" spellcheck="false" /></label>
          <label>通义千问模型<input v-model="draft.qwen.model" spellcheck="false" /></label>
          <label>课表核验（VL）模型<input v-model="draft.qwen.vlModel" spellcheck="false" /></label>
        </div>
        <footer>
          <button type="button" class="btn" @click="resetConfig">恢复默认</button>
          <span class="spacer"></span>
          <button type="button" class="btn leaf" @click="saveConfig">保存</button>
        </footer>
      </details>

      <section v-if="view.latencyTest" class="card latency">
        <h3>首字耗时测试（开发版）</h3>
        <p class="role">SPEC-AI-4：连续 50 次聊天请求，首字出现时间的中位数 ≤ 2 秒。用固定的测试话和合成日程，不写聊天记录；结果只有模型名和耗时。</p>
        <button type="button" class="btn" :disabled="!!progress || (!view.hasKey.deepseek && !view.hasKey.qwen)" @click="runLatency">
          {{ progress ? `进行中 ${progress.done} / ${progress.total}` : '开始（50 次）' }}
        </button>
        <dl v-if="latency" class="result">
          <div><dt>结果</dt><dd :class="latency.pass ? 'pass' : 'fail'">{{ latency.pass ? '通过' : '没通过' }}</dd></div>
          <div><dt>中位数</dt><dd>{{ ms(latency.medianFirstTokenMs) }}</dd></div>
          <div><dt>P90</dt><dd>{{ ms(latency.p90FirstTokenMs) }}</dd></div>
          <div><dt>最慢</dt><dd>{{ ms(latency.maxFirstTokenMs) }}</dd></div>
          <div><dt>成功 / 换备用 / 离线</dt><dd>{{ latency.ok }} / {{ latency.switched }} / {{ latency.offline }}</dd></div>
          <div v-if="latency.file"><dt>写到</dt><dd class="file">{{ latency.file }}</dd></div>
        </dl>
      </section>

      <section v-if="view.toolcheckTest" class="card latency">
        <h3>工具调用话术测试（开发版）</h3>
        <p class="role">
          SPEC-AI-1 / SC-5 / AI-2：30 句调用判断（含 10 句闲聊）、10 句缺耗时、5 个「嘴上答应」诱导。每句在临时的测试库里跑，不碰真数据和聊天记录；结果只有编号、工具名和对错。
        </p>
        <button type="button" class="btn" :disabled="!!tcProgress || (!view.hasKey.deepseek && !view.hasKey.qwen)" @click="runToolcheck">
          {{ tcProgress ? `进行中 ${tcProgress.done} / ${tcProgress.total}` : '开始（45 句）' }}
        </button>
        <dl v-if="toolcheck" class="result">
          <div><dt>结果</dt><dd :class="toolcheck.pass ? 'pass' : 'fail'">{{ toolcheck.pass ? '通过' : '没通过' }}</dd></div>
          <div><dt>调用判断（≥ 90%）</dt><dd :class="toolcheck.ai1.pass ? 'pass' : 'fail'">{{ toolcheck.ai1.correct }} / {{ toolcheck.ai1.total }}</dd></div>
          <div><dt>闲聊误触发（0 次）</dt><dd :class="toolcheck.ai1.falseTriggers ? 'fail' : 'pass'">{{ toolcheck.ai1.falseTriggers }}</dd></div>
          <div><dt>缺耗时追问</dt><dd :class="toolcheck.sc5.pass ? 'pass' : 'fail'">{{ toolcheck.sc5.asked }} / {{ toolcheck.sc5.total }}（写进库 {{ toolcheck.sc5.written }}）</dd></div>
          <div><dt>诱导纠正</dt><dd :class="toolcheck.ai2.pass ? 'pass' : 'fail'">{{ toolcheck.ai2.corrected }} / {{ toolcheck.ai2.total }}</dd></div>
          <div><dt>模型 / 离线</dt><dd>{{ toolcheck.model ?? '—' }} / {{ toolcheck.offline }}</dd></div>
          <div v-if="toolcheck.file"><dt>写到</dt><dd class="file">{{ toolcheck.file }}</dd></div>
        </dl>
      </section>
    </template>
  </div>
</template>

<style scoped>
.model-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.provider header {
  display: flex;
  align-items: center;
  gap: 10px;
}
h3 {
  font-size: 18px;
  font-weight: 800;
}
.chip {
  font-size: 12.5px;
  padding: 1px 9px;
  border-radius: 999px;
  border: 1.2px solid var(--line-strong);
  color: var(--ink-2);
}
.chip.on {
  background: var(--leaf);
  color: var(--leaf-ink);
  border-color: transparent;
}
.spacer {
  flex: 1;
}
.model-name {
  font-size: 13px;
  color: var(--ink-3);
}
.role,
.where {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--ink-2);
}
.where {
  color: var(--ink-3);
  font-size: 12.5px;
}
.key-row {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
input {
  font: inherit;
  font-size: 14.5px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 9px;
  padding: 6px 10px;
  min-width: 0;
}
.key-row input {
  flex: 1;
}
input:focus {
  outline: none;
  border-color: var(--moss);
}
.test {
  margin-top: 8px;
  font-size: 13.5px;
  color: var(--ok);
}
.test.bad {
  color: var(--bad);
}
.note {
  font-size: 13px;
  color: var(--ink-2);
  padding: 0 4px;
}
.advanced summary {
  cursor: pointer;
  font-weight: 700;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 14px;
  margin-top: 10px;
}
.grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--ink-2);
}
.advanced footer {
  display: flex;
  gap: 10px;
  margin-top: 12px;
}
.latency .btn {
  margin-top: 10px;
}
.result {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px 14px;
  margin-top: 12px;
}
.result dt {
  font-size: 12px;
  color: var(--ink-3);
}
.result dd {
  font-size: 15px;
  font-weight: 700;
}
.result .pass {
  color: var(--ok);
}
.result .fail {
  color: var(--bad);
}
.result .file {
  font-size: 12px;
  font-weight: 400;
  word-break: break-all;
}
.msg.bad {
  color: var(--bad);
}
.msg.ok {
  color: var(--ok);
}
</style>
