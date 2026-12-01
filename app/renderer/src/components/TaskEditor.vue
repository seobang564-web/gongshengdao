<script setup lang="ts">
/**
 * 录入 / 修改一个任务（开题 4.1）：类别、名称、截止（作业才有）、预计耗时、可分段、单段最短 / 最长；
 * 每日必做多偏好时段和哪几天做；修改时多一个剩余耗时。没填的取默认值（单段 30–60 分钟，可在作息设置里改）。
 * 检查用和主进程同一套 validateTaskInput；存好以后主进程自动重排。
 * 用原生 <dialog>：Esc 关闭、焦点留在弹窗里。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { PREFERRED_PERIODS, validateTaskInput, type Preferred, type Task, type TaskInput, type TaskKind } from '@shared/schedule'
import { TASK_KINDS } from '@shared/events'
import { TASK_KIND_NAMES } from '@shared/todo'
import { WEEKDAY_SHORT, addDays } from '@shared/timetable'
import { errorText, today } from '../timetable'
import { deleteTask, saveTask } from '../todo'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ task: Task | null }>()
const emit = defineEmits<{ saved: [task: Task]; deleted: [id: number]; close: [] }>()

const PREFERRED_NAMES: Record<Preferred, string> = { morning: '上午', afternoon: '下午', evening: '晚上' }
const KIND_HINT: Record<TaskKind, string> = {
  homework: '有截止时间，比如实验报告。按截止从早到晚排，截止前排不完会提示。',
  daily: '每天都要做、但不固定钟点的习惯，比如背单词 25 分钟。整段放，不拆开。',
  flexible: '没有硬性截止、有空就做的事，比如考研复习。只排今天剩下的空档。',
}

const defaults = ref({ minSeg: 30, maxSeg: 60 })
onMounted(async () => {
  try {
    const s = await window.gsd.invoke('schedule:get')
    defaults.value = { minSeg: s.config.defaultMinSeg, maxSeg: s.config.defaultMaxSeg }
  } catch {
    // 读不到就用 30 / 60
  }
})

const t = props.task
const draft = reactive({
  kind: (t?.kind ?? 'homework') as TaskKind,
  title: t?.title ?? '',
  deadlineDate: t?.deadline?.date ?? addDays(today.value, 1),
  deadlineTime: t?.deadline?.time ?? '23:59',
  estimateMin: (t?.estimateMin ?? null) as number | null,
  remainingMin: (t?.remainingMin ?? null) as number | null,
  splittable: t?.splittable ?? true,
  customSeg: t ? t.minSeg !== 30 || t.maxSeg !== 60 : false,
  minSeg: (t?.minSeg ?? null) as number | null,
  maxSeg: (t?.maxSeg ?? null) as number | null,
  preferred: (t?.preferred ?? '') as Preferred | '',
  weekdays: t?.weekdays ?? 127,
})

// 还没开始做的任务（剩余 = 预计），改预计耗时时剩余跟着改
const untouched = t ? t.remainingMin === t.estimateMin : true
watch(
  () => draft.estimateMin,
  (v) => {
    if (untouched && t) draft.remainingMin = v
  },
)
// 换类别时给可分段换成那一类的默认值
watch(
  () => draft.kind,
  (k) => {
    if (!t) draft.splittable = k !== 'daily'
  },
)

const input = computed<TaskInput>(() => {
  const kind = draft.kind
  const base: TaskInput = {
    id: t?.id,
    title: draft.title,
    kind,
    deadline: kind === 'homework' ? { date: draft.deadlineDate, time: draft.deadlineTime } : null,
    estimateMin: draft.estimateMin ?? NaN,
    splittable: kind === 'daily' ? false : draft.splittable,
  }
  if (t && kind !== 'daily') base.remainingMin = draft.remainingMin ?? NaN
  if (draft.splittable && kind !== 'daily' && draft.customSeg) {
    base.minSeg = draft.minSeg ?? NaN
    base.maxSeg = draft.maxSeg ?? NaN
  } else if (t) {
    base.minSeg = defaults.value.minSeg
    base.maxSeg = Math.max(defaults.value.minSeg, defaults.value.maxSeg)
  }
  if (kind === 'daily') {
    base.preferred = draft.preferred || null
    base.weekdays = draft.weekdays
  }
  return base
})

const errors = computed(() => validateTaskInput(input.value))
const tried = ref(false)
const saving = ref(false)
const saveError = ref<string | null>(null)
const confirmingDelete = ref(false)

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

function toggleDay(i: number) {
  const bit = 1 << i
  const next = draft.weekdays ^ bit
  if (next !== 0) draft.weekdays = next
}

async function save() {
  tried.value = true
  saveError.value = null
  if (errors.value.length) return
  saving.value = true
  try {
    emit('saved', await saveTask(input.value))
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}

async function remove() {
  if (!t) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  try {
    await deleteTask(t.id)
    emit('deleted', t.id)
  } catch (e) {
    saveError.value = errorText(e)
  }
}
</script>

<template>
  <dialog ref="dialog" class="editor" aria-labelledby="task-editor-title" data-smoke="task-editor" @close="emit('close')">
    <form method="dialog" novalidate @submit.prevent="save">
      <header>
        <h2 id="task-editor-title">{{ task ? '修改任务' : '添加任务' }}</h2>
        <button type="button" class="icon-btn" aria-label="关闭" @click="dialog?.close()">
          <AppIcon name="close" />
        </button>
      </header>

      <fieldset class="kinds">
        <legend class="sr-only">类别</legend>
        <label v-for="k in TASK_KINDS" :key="k" :class="{ on: draft.kind === k }">
          <input v-model="draft.kind" type="radio" name="kind" :value="k" class="sr-only" />
          {{ TASK_KIND_NAMES[k] }}
        </label>
      </fieldset>
      <p class="hint">{{ KIND_HINT[draft.kind] }}</p>

      <label>
        <span>名称</span>
        <input v-model="draft.title" type="text" maxlength="60" placeholder="如 实验报告" autofocus data-smoke="task-title" />
      </label>

      <div v-if="draft.kind === 'homework'" class="row two">
        <label>
          <span>截止日期</span>
          <input v-model="draft.deadlineDate" type="date" data-smoke="task-deadline-date" />
        </label>
        <label>
          <span>截止钟点</span>
          <input v-model="draft.deadlineTime" type="time" data-smoke="task-deadline-time" />
        </label>
      </div>

      <div class="row two">
        <label>
          <span>{{ draft.kind === 'daily' ? '每天做多少分钟' : '预计耗时（分钟）' }}</span>
          <input v-model.number="draft.estimateMin" type="number" min="1" max="6000" step="5" placeholder="如 120" data-smoke="task-estimate" />
        </label>
        <label v-if="task && draft.kind !== 'daily'">
          <span>还剩多少分钟</span>
          <input v-model.number="draft.remainingMin" type="number" min="0" max="6000" step="5" />
        </label>
      </div>

      <template v-if="draft.kind !== 'daily'">
        <label class="check">
          <input v-model="draft.splittable" type="checkbox" />
          <span>可以分几段做</span>
        </label>
        <div v-if="draft.splittable" class="seg">
          <label class="check">
            <input v-model="draft.customSeg" type="checkbox" />
            <span>自己定每段多长（默认 {{ defaults.minSeg }}–{{ defaults.maxSeg }} 分钟）</span>
          </label>
          <div v-if="draft.customSeg" class="row two">
            <label>
              <span>每段最短（分钟）</span>
              <input v-model.number="draft.minSeg" type="number" min="5" max="600" step="5" :placeholder="String(defaults.minSeg)" />
            </label>
            <label>
              <span>每段最长（分钟）</span>
              <input v-model.number="draft.maxSeg" type="number" min="5" max="600" step="5" :placeholder="String(defaults.maxSeg)" />
            </label>
          </div>
        </div>
        <p v-else class="hint">不分段：要找一个足够长的连续空档一次做完。</p>
      </template>

      <template v-else>
        <div class="row two">
          <label>
            <span>偏好时段</span>
            <select v-model="draft.preferred">
              <option value="">不限</option>
              <option v-for="p in PREFERRED_PERIODS" :key="p" :value="p">{{ PREFERRED_NAMES[p] }}</option>
            </select>
          </label>
          <div class="days-field">
            <span>哪几天做</span>
            <div class="days" role="group" aria-label="哪几天做">
              <button
                v-for="i in 7"
                :key="i"
                type="button"
                :class="{ on: (draft.weekdays & (1 << (i - 1))) !== 0 }"
                :aria-pressed="(draft.weekdays & (1 << (i - 1))) !== 0"
                @click="toggleDay(i - 1)"
              >
                {{ WEEKDAY_SHORT[i].slice(1) }}
              </button>
            </div>
          </div>
        </div>
      </template>

      <ul v-if="tried && errors.length" class="err">
        <li v-for="e in errors" :key="e">{{ e }}</li>
      </ul>
      <p v-if="saveError" class="err" role="alert">{{ saveError }}</p>

      <footer>
        <button v-if="task" type="button" class="btn danger" @click="remove">
          {{ confirmingDelete ? '真的删掉（排好的段一起删）' : '删除任务' }}
        </button>
        <span class="spacer"></span>
        <button type="button" class="btn" @click="dialog?.close()">取消</button>
        <button type="submit" class="btn leaf" :disabled="saving || (tried && errors.length > 0)" :aria-busy="saving" data-smoke="task-save">
          保存并排程
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.editor {
  width: min(560px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  padding: 0;
  color: var(--ink);
  background: var(--bg);
  border: 1.5px solid var(--line-strong);
  border-radius: 16px;
  box-shadow: 0 24px 60px -20px light-dark(rgb(60 70 30 / 0.45), rgb(0 0 0 / 0.8));
}
.editor[open] {
  animation: rise 0.3s var(--ease-out);
}
.editor::backdrop {
  background: light-dark(rgb(40 45 25 / 0.28), rgb(0 0 0 / 0.55));
}
form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 22px 20px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  font-size: 22px;
  font-weight: 800;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--ink-2);
  background: none;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
.icon-btn:hover {
  background: var(--card);
}

/* —— 类别：三段的切换条 —— */
.kinds {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  margin: 0;
  padding: 4px;
  border: 1.5px solid var(--line-strong);
  border-radius: 11px;
  background: var(--card);
}
.kinds label {
  display: grid;
  place-items: center;
  height: 34px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-2);
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.2s ease;
}
.kinds label.on {
  color: var(--leaf-ink);
  background: var(--leaf);
}
.kinds label:has(input:focus-visible) {
  outline: 2px solid var(--moss);
  outline-offset: 1px;
}

.row {
  display: grid;
  gap: 12px;
}
.row.two {
  grid-template-columns: 1fr 1fr;
}
label,
.days-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
label > span:first-child,
.days-field > span {
  font-size: 13px;
  color: var(--ink-2);
}
label.check {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
label.check > span:first-child {
  font-size: 14.5px;
  color: var(--ink);
}
label.check input {
  width: 17px;
  height: 17px;
}
.seg {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-left: 25px;
}
input:not([type='checkbox'], [type='radio']),
select {
  height: 36px;
  padding: 0 10px;
  font: inherit;
  font-size: 14.5px;
  color: var(--ink);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 9px;
  min-width: 0;
}
.days {
  display: flex;
  gap: 4px;
}
.days button {
  flex: 1;
  height: 36px;
  font: inherit;
  font-size: 14px;
  color: var(--ink-2);
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 8px;
  cursor: pointer;
}
.days button.on {
  color: var(--leaf-ink);
  background: var(--leaf);
  border-color: var(--leaf-line);
}
.hint {
  font-size: 13px;
  color: var(--ink-3);
  margin-top: -4px;
}
.err {
  color: var(--bad);
  font-size: 13.5px;
  padding-left: 1.2em;
}
p.err {
  padding-left: 0;
}
footer {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.spacer {
  flex: 1;
}
.btn.danger {
  color: var(--bad);
  border-color: var(--bad);
}
</style>
