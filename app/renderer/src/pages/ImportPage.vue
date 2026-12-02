<script setup lang="ts">
/**
 * 导入课表（8 号分支）：选图 → 识别 → 核对 → 保存进课表。
 *
 * 选图：拖进来、Ctrl+V 粘贴、或「选择图片」；「拍的照片」开关默认自动判断（照片会做透视校正）。
 * 核对（开题 3.4、SPEC-TT-5）：左边校正后的原图和每门课的框，右边「星期 × 节次」网格，点哪边都选中同一条；
 *   下面编辑选中的那条。标黄规则在 @shared/timetable-import/review.ts，标黄没处理完「保存进课表」不可用。
 * AI 核验（设置 → 课表导入）：开了且接上 AI 时，主进程已经把 AI 的说法对比进草稿，这里只负责显示和「采用 AI」。
 * 「没认出来」时可以「用 AI 识别」（9 号分支）：先弹框说明会上传这一张图片，同意才调通义千问 VL，结果进同一个核对页。
 * 「全部确认无误」：还黄着的里能靠确认解除的一次全确认（用户 12-02 要的）；周次没看懂、重复、不合法的照样要自己改。
 * 保存：课表里已经有课时选「替换 / 追加」（默认替换），先看影响再确认；保存后回课程表。
 * 草稿只在这个页面的内存里；离开页面前提醒，确认离开就删掉这次的临时文件。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { parseWeeks } from '@shared/timetable'
import {
  confirmAll,
  confirmableCount,
  reviewState,
  toCourseInputs,
  type Draft,
  type ExistingSlot,
  type ImportInput,
  type ImportMode,
  type ImportSummary,
  type ImportView,
  type ReviewContext,
} from '@shared/timetable-import'
import AppIcon from '../components/AppIcon.vue'
import DraftEditor from '../components/DraftEditor.vue'
import ImportGrid from '../components/ImportGrid.vue'
import ImportImage, { type ImageMark } from '../components/ImportImage.vue'
import LeafSprig from '../components/LeafSprig.vue'
import { ensureTimetable, errorText, reloadTimetable, timetable } from '../timetable'

const router = useRouter()
type Step = 'pick' | 'busy' | 'review' | 'error'
const step = ref<Step>('pick')
const shotMode = ref<'auto' | 'photo' | 'screenshot'>('auto')
const error = ref<{ code: string; message: string } | null>(null)
const view = ref<Extract<ImportView, { ok: true }> | null>(null)
const drafts = ref<Draft[]>([])
const selected = ref<string | null>(null)
const acked = ref(false)
const mode = ref<ImportMode>('replace')
const dragging = ref(false)
let saved = false

onMounted(() => {
  void ensureTimetable()
  // 先把 OCR 模型加载好，选完图少等几秒；失败不要紧，识别时会再报
  void window.gsd.invoke('import:warmup').catch(() => {})
  window.addEventListener('paste', onPaste)
})
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))

// —— 选图 ——
async function pick() {
  const path = await window.gsd.invoke('import:pickImage')
  if (path) await run({ path, mode: shotMode.value })
}
function onDrop(e: DragEvent) {
  dragging.value = false
  const file = e.dataTransfer?.files?.[0]
  if (!file) return
  const path = window.gsd.pathForFile(file)
  if (path) void run({ path, mode: shotMode.value })
  else void fromBlob(file)
}
async function fromBlob(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  await run({ bytes, type: file.type, mode: shotMode.value })
}
function onPaste(e: ClipboardEvent) {
  if (step.value !== 'pick' && step.value !== 'error') return
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
  const file = item?.getAsFile()
  if (!file) return
  e.preventDefault()
  void fromBlob(file)
}

async function run(input: ImportInput) {
  step.value = 'busy'
  error.value = null
  try {
    const r = await window.gsd.invoke('import:recognize', input)
    if (!r.ok) {
      error.value = { code: r.code, message: r.message }
      step.value = 'error'
      return
    }
    show(r)
  } catch (e) {
    error.value = { code: 'failed', message: errorText(e) }
    step.value = 'error'
  }
}

function show(r: Extract<ImportView, { ok: true }>) {
  {
    view.value = r
    drafts.value = r.drafts
    acked.value = r.warnings.length === 0
    bulkNote.value = null
    selected.value = null
    mode.value = 'replace'
    step.value = 'review'
    // 先选中第一条待确认的
    selected.value = state.value.pending[0] ?? drafts.value[0]?.key ?? null
  }
}

// —— 「没认出来」时用 AI 识别（9 号分支）：只有填了通义千问密钥才能点；点了先弹框同意上传这一张 ——
const qwenReady = ref(false)
const aiDialog = ref<HTMLDialogElement | null>(null)
const aiBusy = ref(false)
const aiError = ref<string | null>(null)
onMounted(async () => {
  try {
    qwenReady.value = (await window.gsd.invoke('model:getConfig')).hasKey.qwen
  } catch {
    qwenReady.value = false
  }
})
async function aiRecognize() {
  aiDialog.value?.close()
  if (!view.value) return
  aiBusy.value = true
  aiError.value = null
  try {
    const r = await window.gsd.invoke('import:aiRecognize', view.value.sessionId, true)
    if (r.ok) show(r)
    else aiError.value = r.message
  } catch (e) {
    aiError.value = errorText(e)
  } finally {
    aiBusy.value = false
  }
}

function again() {
  if (view.value) void window.gsd.invoke('import:discard', view.value.sessionId)
  view.value = null
  drafts.value = []
  step.value = 'pick'
}

// —— 核对 ——
const periodCount = computed(() => timetable.value?.periods.length ?? 10)
const hasExisting = computed(() => (timetable.value?.courses.length ?? 0) > 0)
const existingSlots = computed<ExistingSlot[]>(() =>
  (timetable.value?.courses ?? []).flatMap((c) =>
    c.slots.map((s) => ({ name: c.name, teacher: c.teacher, weekday: s.weekday, startPeriod: s.startPeriod, endPeriod: s.endPeriod, weeks: s.weeks })),
  ),
)
const ctx = computed<ReviewContext>(() => ({
  periodCount: periodCount.value,
  existing: hasExisting.value && mode.value === 'append' ? existingSlots.value : [],
}))
const state = computed(() => reviewState(drafts.value, ctx.value, view.value?.warnings ?? [], acked.value))
const rows = computed(() => Math.max(periodCount.value, view.value?.maxPeriod ?? 0, ...drafts.value.map((d) => d.endPeriod)))
const current = computed(() => drafts.value.find((d) => d.key === selected.value) ?? null)
const marks = computed<ImageMark[]>(() =>
  drafts.value
    .filter((d) => d.box)
    .map((d) => ({
      key: d.key,
      box: d.box!,
      state: state.value.pending.includes(d.key) ? 'flag' : 'ok',
      label: d.name || '（没有课程名）',
    })),
)
const total = computed(() => drafts.value.length)
const noWeeks = computed(() => drafts.value.filter((d) => !d.weeksText.trim()))
const fillWeeks = ref('1-16周')
const fillOk = computed(() => parseWeeks(fillWeeks.value).ok)

function update(d: Draft) {
  drafts.value = drafts.value.map((x) => (x.key === d.key ? d : x))
}
function nextKey(): string {
  const n = Math.max(0, ...drafts.value.map((d) => Number(d.key.replace(/\D/g, '')) || 0))
  return `d${n + 1}`
}
function remove() {
  const k = selected.value
  if (!k) return
  const i = drafts.value.findIndex((d) => d.key === k)
  drafts.value = drafts.value.filter((d) => d.key !== k)
  selected.value = drafts.value[Math.min(i, drafts.value.length - 1)]?.key ?? null
}
function split() {
  const d = current.value
  if (!d) return
  const copy: Draft = { ...d, key: nextKey(), source: 'manual', conf: { name: null, teacher: null, weeksText: null, room: null }, edited: [], confirmedSig: null, ai: undefined, fixes: [] }
  drafts.value = [...drafts.value, copy]
  selected.value = copy.key
}
function add(weekday: number, period: number) {
  const d: Draft = {
    key: nextKey(),
    source: 'manual',
    box: null,
    weekday,
    startPeriod: period,
    endPeriod: period,
    name: '',
    teacher: '',
    weeksText: '1-16周',
    room: '',
    conf: { name: null, teacher: null, weeksText: null, room: null },
    fixes: [],
    edited: ['name', 'teacher', 'weeksText', 'room', 'time'],
    confirmedSig: null,
  }
  drafts.value = [...drafts.value, d]
  selected.value = d.key
}
function nextPending() {
  const p = state.value.pending
  if (!p.length) return
  const i = p.indexOf(selected.value ?? '')
  selected.value = p[(i + 1) % p.length]
}
const confirmable = computed(() => confirmableCount(state.value))
const bulkNote = ref<string | null>(null)
function confirmRest() {
  const n = confirmable.value
  if (!n) return
  if (!window.confirm(`把 ${n} 条标黄的都当作没问题？\n\n确认前最好对着左边原图扫一眼。确认以后再改哪条，那条的确认就作废。`)) return
  const r = confirmAll(drafts.value, ctx.value)
  drafts.value = r.drafts
  acked.value = true
  bulkNote.value = r.left ? `已确认 ${r.confirmed} 条；还有 ${r.left} 条（周次没看懂、重复或不合法）要改了才能保存` : null
  if (r.left) selected.value = state.value.pending[0] ?? selected.value
}
watch(confirmable, (n) => {
  if (n === 0 && state.value.pending.length === 0) bulkNote.value = null
})
function applyFill() {
  if (!fillOk.value) return
  drafts.value = drafts.value.map((d) =>
    d.weeksText.trim() ? d : { ...d, weeksText: fillWeeks.value, edited: d.edited.includes('weeksText') ? d.edited : [...d.edited, 'weeksText'] },
  )
}

// —— 保存 ——
const dialog = ref<HTMLDialogElement | null>(null)
const preview = ref<ImportSummary | null>(null)
const saveError = ref<string | null>(null)
const busy = ref(false)
async function openSave() {
  if (!state.value.canSave) return
  saveError.value = null
  preview.value = null
  dialog.value?.showModal()
  try {
    preview.value = await window.gsd.invoke('import:preview', toCourseInputs(drafts.value), hasExisting.value ? mode.value : 'append')
  } catch (e) {
    saveError.value = errorText(e)
  }
}
async function save() {
  if (!view.value) return
  busy.value = true
  saveError.value = null
  try {
    await window.gsd.invoke('import:save', view.value.sessionId, toCourseInputs(drafts.value), hasExisting.value ? mode.value : 'append')
    saved = true
    dialog.value?.close()
    await reloadTimetable()
    await router.push('/timetable')
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    busy.value = false
  }
}
watch(mode, () => (preview.value = null))

// —— 离开 ——
onBeforeRouteLeave(() => {
  if (step.value === 'review' && !saved && drafts.value.length && !window.confirm('核对结果还没保存，离开就丢掉了。确定离开吗？')) return false
  if (view.value && !saved) void window.gsd.invoke('import:discard', view.value.sessionId)
  return true
})

const methodText = computed(() => {
  const v = view.value
  if (!v) return ''
  const how = { grid: '按表格线识别', cluster: '没有表格线，按文字位置推算', vlm: 'AI 识别', failed: '没认出来' }[v.method]
  return `${how}${v.image.warped ? ' · 已做透视校正' : ''} · 用时 ${(v.ms / 1000).toFixed(1)} 秒`
})
const aiText = computed(() => {
  const a = view.value?.ai
  if (!a) return ''
  if (a.state === 'off') return '本次没用 AI 核验（设置 → 课表导入 里可以打开）'
  if (a.state === 'unavailable') return 'AI 核验已打开，但还没填通义千问的密钥（设置 → 模型密钥），这次只用了本地识别'
  if (a.state === 'done') return '本次已用 AI 核验：课表图片发给了通义千问，和本地结果不一致的地方标黄了'
  return `AI 核验没成功（${'message' in a ? a.message : '原因不明'}），这次只用了本地识别`
})
const errorHelp = computed(() => {
  switch (error.value?.code) {
    case 'deps_missing':
      return '识别要用的 Python 依赖还没装。课表照样可以手动录入。'
    case 'service_down':
      return '识别服务没起来（可以在「设置 → 诊断」里看原因）。课表照样可以手动录入。'
    case 'bad_image':
      return '换一张图片试试。'
    default:
      return '换一张更清楚的图，或者手动录入。'
  }
})
</script>

<template>
  <section class="page import" @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="onDrop">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">导入课表</h1>
          <p class="sub">{{ step === 'review' ? methodText : '截图或拍照都行，识别完逐格核对再保存' }}</p>
        </div>
      </div>
      <RouterLink class="btn" to="/timetable"><AppIcon name="prev" />回课程表</RouterLink>
    </header>

    <!-- 选图 -->
    <div v-if="step === 'pick' || step === 'busy'" class="drop card rise" :class="{ dragging, busy: step === 'busy' }" data-smoke="import-drop">
      <template v-if="step === 'pick'">
        <AppIcon name="image" class="big" />
        <p class="lead">把课表截图或照片拖到这里，或者 Ctrl+V 粘贴</p>
        <button type="button" class="btn leaf" @click="pick"><AppIcon name="import" />选择图片</button>
        <div class="shot" role="radiogroup" aria-label="图片类型">
          <label><input v-model="shotMode" type="radio" value="auto" />自动判断</label>
          <label><input v-model="shotMode" type="radio" value="screenshot" />截图</label>
          <label><input v-model="shotMode" type="radio" value="photo" />拍的照片（做透视校正）</label>
        </div>
        <p class="note">图片只在这台电脑上识别，用完就删掉，不会上传（除非你在设置里打开了 AI 核验）。</p>
      </template>
      <template v-else>
        <span class="spinner" aria-hidden="true"></span>
        <p class="lead" role="status">正在识别……第一次要加载模型，可能要十几秒</p>
      </template>
    </div>

    <!-- 出错 -->
    <div v-else-if="step === 'error'" class="card err rise" role="alert" data-smoke="import-error">
      <p><strong>没能识别：</strong>{{ error?.message }}</p>
      <p class="help">{{ errorHelp }}</p>
      <div class="actions">
        <button type="button" class="btn leaf" @click="step = 'pick'">换一张图</button>
        <RouterLink class="btn" to="/timetable">去手动录入</RouterLink>
      </div>
    </div>

    <!-- 核对 -->
    <template v-else-if="view">
      <div class="bar rise">
        <span class="count" data-smoke="import-count">共 {{ total }} 条 · 待确认 <strong>{{ state.pending.length }}</strong> 条</span>
        <button type="button" class="btn small" :disabled="!state.pending.length" @click="nextPending">下一个待确认</button>
        <button
          v-if="confirmable"
          type="button"
          class="btn small"
          title="还黄着的里，能靠「确认无误」解除的一次全部确认"
          data-smoke="import-confirm-all"
          @click="confirmRest"
        >
          <AppIcon name="check" />全部确认无误（{{ confirmable }}）
        </button>
        <span class="spacer"></span>
        <div v-if="hasExisting" class="mode" role="radiogroup" aria-label="保存方式">
          <label><input v-model="mode" type="radio" value="replace" />替换现有课表</label>
          <label><input v-model="mode" type="radio" value="append" />追加到现有课表</label>
        </div>
        <button type="button" class="btn small" @click="again">换一张图</button>
        <button
          type="button"
          class="btn leaf"
          :disabled="!state.canSave"
          :title="state.blockers.join('；')"
          data-smoke="import-save"
          @click="openSave"
        >
          保存进课表
        </button>
      </div>

      <p class="ai-note" :class="view.ai.state" data-smoke="import-ai">{{ aiText }}</p>
      <p v-if="bulkNote" class="ai-note bulk" role="status" data-smoke="import-bulk-note">{{ bulkNote }}</p>
      <div v-if="view.warnings.length" class="warnings card" :class="{ acked }" role="note" data-smoke="import-warnings">
        <ul>
          <li v-for="(w, i) in view.warnings" :key="i"><AppIcon name="alert" />{{ w }}</li>
        </ul>
        <button v-if="!acked" type="button" class="btn small" @click="acked = true">知道了</button>
        <span v-else class="acked-text"><AppIcon name="check" />已读</span>
      </div>
      <div v-if="noWeeks.length" class="fill card">
        有 {{ noWeeks.length }} 条没写周次，全部填成
        <input v-model="fillWeeks" type="text" aria-label="统一填的周次" :class="{ bad: !fillOk }" />
        <button type="button" class="btn small" :disabled="!fillOk" @click="applyFill">填上</button>
      </div>

      <div v-if="view.method === 'failed'" class="card err" role="alert" data-smoke="import-failed">
        <p><strong>没认出来：</strong>{{ view.failure }}</p>
        <p class="help">可以在右边网格里点空格一门一门加，或者换一张更清楚的图。</p>
        <p v-if="aiError" class="help bad">{{ aiError }}</p>
        <p v-else-if="!qwenReady" class="help">填了通义千问的密钥（设置 → 模型密钥）以后，可以让 AI 来认这张图。</p>
        <div class="actions">
          <button
            type="button"
            class="btn"
            :disabled="!qwenReady || aiBusy"
            :title="qwenReady ? '把这张图片发给通义千问识别（会先问你）' : '先在 设置 → 模型密钥 里填通义千问的密钥'"
            data-smoke="import-ai-recognize"
            @click="aiDialog?.showModal()"
          >
            {{ aiBusy ? 'AI 识别中…' : '用 AI 识别' }}
          </button>
          <RouterLink class="btn" to="/timetable">去手动录入</RouterLink>
        </div>
      </div>

      <div class="panes">
        <ImportImage
          v-if="view.imageUrl"
          class="left"
          :url="view.imageUrl"
          :width="view.image.width"
          :height="view.image.height"
          :marks="marks"
          :selected="selected"
          @select="selected = $event"
        />
        <div class="right">
          <div class="card grid-card" data-smoke="import-grid">
            <ImportGrid :drafts="drafts" :flags="state.flags" :rows="rows" :selected="selected" @select="selected = $event" @add="add" />
          </div>
        </div>
      </div>
      <DraftEditor
        v-if="current"
        class="editor-slot"
        :key="current.key"
        :draft="current"
        :flags="state.flags[current.key] ?? []"
        :rows="rows"
        :pending-left="state.pending.length"
        @update="update"
        @remove="remove"
        @split="split"
        @next="nextPending"
      />
    </template>

    <dialog ref="aiDialog" class="save-dialog" aria-labelledby="ai-title" data-smoke="import-ai-dialog">
      <h2 id="ai-title">用 AI 识别这张课表？</h2>
      <p class="sub">会把这张课表图片发给通义千问（阿里云的模型）识别。图片里有你的课程、老师、教室这些信息。</p>
      <p class="sub">只发这一张，不发别的，也不会改设置。识别出来的结果照样要你逐条核对。</p>
      <footer>
        <button type="button" class="btn" @click="aiDialog?.close()">先不了</button>
        <span class="spacer"></span>
        <button type="button" class="btn leaf" data-smoke="import-ai-go" @click="aiRecognize">同意并识别</button>
      </footer>
    </dialog>

    <dialog ref="dialog" class="save-dialog" aria-labelledby="save-title" data-smoke="import-save-dialog">
      <h2 id="save-title">保存进课表</h2>
      <p v-if="!hasExisting" class="sub">课表现在是空的，会新建下面这些课。</p>
      <p v-else-if="mode === 'replace'" class="sub">替换现有课表：同名的课对上以后更新，星期和节次都没变的上课时间保留（上面的调课记录还在），导入里没有的旧课会删掉。</p>
      <p v-else class="sub">追加：已有的课不动，只加新的；完全一样的上课时间跳过。</p>
      <dl v-if="preview" class="summary">
        <div><dt>新建</dt><dd>{{ preview.addCourses }} 门课</dd></div>
        <div><dt>更新</dt><dd>{{ preview.updateCourses }} 门课</dd></div>
        <div v-if="preview.removeCourses"><dt>删除</dt><dd class="warn">{{ preview.removeCourses }} 门课</dd></div>
        <div><dt>上课时间</dt><dd>新加 {{ preview.addSlots }}、保留 {{ preview.keepSlots }}<template v-if="preview.removeSlots">、删掉 {{ preview.removeSlots }}</template><template v-if="preview.skipSlots">、已有跳过 {{ preview.skipSlots }}</template></dd></div>
        <div v-if="preview.removeOverrides"><dt>调课记录</dt><dd class="warn">会跟着删掉 {{ preview.removeOverrides }} 条</dd></div>
      </dl>
      <p v-else-if="!saveError" class="sub">正在算……</p>
      <p v-if="saveError" class="err-text" role="alert">{{ saveError }}</p>
      <footer>
        <button type="button" class="btn" @click="dialog?.close()">再看看</button>
        <span class="spacer"></span>
        <button type="button" class="btn leaf" :disabled="!preview || busy" :aria-busy="busy" data-smoke="import-save-confirm" @click="save">确认保存</button>
      </footer>
    </dialog>
  </section>
</template>

<style scoped>
.import {
  display: flex;
  flex-direction: column;
  gap: 10px;
  /* 核对时一屏放下：原图和网格占剩下的高度，编辑面板在底下 */
  height: 100%;
}
.import .page-head {
  margin-bottom: 0;
}
.drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 48px 24px;
  border-style: dashed;
  text-align: center;
}
.drop.dragging {
  background: var(--leaf-hi);
  border-color: var(--leaf-line);
}
.drop .big {
  width: 48px;
  height: 48px;
  color: var(--moss);
}
.lead {
  font-size: 17px;
}
.shot,
.mode {
  display: flex;
  gap: 14px;
  font-size: 14px;
  color: var(--ink-2);
}
.shot label,
.mode label {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.note {
  font-size: 13px;
  color: var(--ink-3);
}
.spinner {
  width: 36px;
  height: 36px;
  border: 3px solid var(--moss);
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
.err {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.err strong {
  color: var(--bad);
}
.help {
  color: var(--ink-2);
  font-size: 14px;
}
.help.bad {
  color: var(--bad);
}
.actions {
  display: flex;
  gap: 10px;
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}
.count strong {
  color: var(--warn);
  font-size: 17px;
}
.spacer {
  flex: 1;
}
.ai-note {
  font-size: 13px;
  color: var(--ink-2);
  padding: 0 6px;
}
.ai-note.done {
  color: var(--ink);
}
.warnings {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px 14px;
  background: var(--flag-fill);
  border-color: var(--flag-edge);
}
.warnings.acked {
  background: var(--card);
  border-color: var(--line-strong);
}
.warnings ul {
  flex: 1;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
}
.warnings li {
  display: flex;
  gap: 6px;
}
.warnings li .icon {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 4px;
  color: var(--warn);
}
.acked-text {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--ok);
  white-space: nowrap;
}
.acked-text .icon {
  width: 16px;
  height: 16px;
}
.fill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  font-size: 14px;
}
.fill input {
  width: 9em;
  font: inherit;
  padding: 3px 8px;
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
  background: var(--card);
  color: var(--ink);
}
.fill input.bad {
  border-color: var(--bad);
}
.panes {
  flex: 1 1 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 12px;
  min-height: 260px;
}
.editor-slot {
  flex: none;
  max-height: 44%;
  overflow: auto;
  border-radius: 12px;
}
.panes .left {
  min-height: 0;
}
.right {
  min-height: 0;
  overflow: auto;
}
.grid-card {
  padding: 6px;
}
.save-dialog {
  width: min(480px, calc(100vw - 48px));
  padding: 20px 22px 18px;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.save-dialog::backdrop {
  background: light-dark(rgb(40 45 20 / 0.25), rgb(0 0 0 / 0.5));
}
.save-dialog h2 {
  font-size: 22px;
  margin-bottom: 6px;
}
.save-dialog .sub {
  font-size: 14px;
  color: var(--ink-2);
  margin-bottom: 10px;
}
.summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 12px;
  font-size: 15px;
}
.summary div {
  display: flex;
  gap: 12px;
}
.summary dt {
  width: 5em;
  color: var(--ink-2);
}
.summary .warn {
  color: var(--warn);
  font-weight: 700;
}
.err-text {
  color: var(--bad);
  font-size: 14px;
  margin-bottom: 8px;
}
.save-dialog footer {
  display: flex;
  gap: 10px;
}
</style>
