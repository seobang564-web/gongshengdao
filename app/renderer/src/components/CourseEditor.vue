<script setup lang="ts">
/**
 * 手动录入 / 修改一门课：课程名、教师，和若干个上课时间（星期、节次、周次、教室）。
 * 周次一边输入一边解析，下面 20 个方格跟着亮；也可以直接点方格，输入框里换成规范写法。
 * 检查用的是和主进程同一套 validateCourseInput；周次解析不了、节次不对时不让保存。
 * 用原生 <dialog>：Esc 关闭、焦点留在弹窗里，都是浏览器管的。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import {
  WEEKDAY_SHORT,
  formatWeeks,
  parseWeeks,
  slotTime,
  validateCourseInput,
  type Course,
  type CourseInput,
  type PeriodTime,
} from '@shared/timetable'
import { errorText } from '../timetable'
import AppIcon from './AppIcon.vue'
import WeekBoxes from './WeekBoxes.vue'

const props = defineProps<{
  /** 要改的课；新建时是 null */
  course: Course | null
  /** 新建时预填的星期和节次（在周视图里点了哪个空格） */
  preset?: { weekday: number; period: number } | null
  periods: PeriodTime[]
  currentWeek?: number | null
}>()
const emit = defineEmits<{ saved: [course: Course]; deleted: [id: number]; close: [] }>()

interface DraftSlot {
  key: number
  id?: number
  weekday: number
  startPeriod: number
  endPeriod: number
  weeksText: string
  room: string
}

let nextKey = 1
const periodCount = computed(() => props.periods.length)

function blankSlot(weekday = 1, period = 1): DraftSlot {
  const start = Math.min(period, periodCount.value)
  return {
    key: nextKey++,
    weekday,
    startPeriod: start,
    endPeriod: Math.min(start + 1, periodCount.value),
    weeksText: '1-16周',
    room: '',
  }
}

const draft = reactive({
  name: props.course?.name ?? '',
  teacher: props.course?.teacher ?? '',
  slots: props.course
    ? props.course.slots.map((s) => ({ key: nextKey++, ...s }))
    : [blankSlot(props.preset?.weekday, props.preset?.period)],
})

const tried = ref(false)
const saving = ref(false)
const saveError = ref<string | null>(null)
const confirmingDelete = ref(false)

const input = computed<CourseInput>(() => ({
  id: props.course?.id,
  name: draft.name,
  teacher: draft.teacher,
  slots: draft.slots.map(({ id, weekday, startPeriod, endPeriod, weeksText, room }) => ({
    id,
    weekday,
    startPeriod,
    endPeriod,
    weeksText,
    room,
  })),
}))
const errors = computed(() => validateCourseInput(input.value, periodCount.value))
const errorAt = (where: string) => errors.value.find((e) => e.where === where)?.message
/** 周次的错误一边输入一边显示；别的等点过一次保存再显示，免得一打开就满屏红字 */
const shown = (where: string) => (tried.value || where.endsWith('weeksText') ? errorAt(where) : undefined)

function weeksBits(text: string): number {
  const r = parseWeeks(text)
  return r.ok ? r.bits : 0
}
function setBits(slot: DraftSlot, bits: number) {
  slot.weeksText = bits === 0 ? '' : formatWeeks(bits)
}
function timeOf(slot: DraftSlot): string {
  try {
    const t = slotTime(props.periods, slot.startPeriod, slot.endPeriod)
    return `${t.start}–${t.end}`
  } catch {
    return ''
  }
}
function onStartChange(slot: DraftSlot) {
  if (slot.endPeriod < slot.startPeriod) slot.endPeriod = slot.startPeriod
}

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

async function save() {
  tried.value = true
  saveError.value = null
  if (errors.value.length) return
  saving.value = true
  try {
    emit('saved', await window.gsd.invoke('timetable:saveCourse', input.value))
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}

async function remove() {
  if (!props.course) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  try {
    await window.gsd.invoke('timetable:deleteCourse', props.course.id)
    emit('deleted', props.course.id)
  } catch (e) {
    saveError.value = errorText(e)
  }
}

const PERIOD_OPTIONS = computed(() => props.periods.map((p) => p.period))
</script>

<template>
  <dialog ref="dialog" class="editor" aria-labelledby="editor-title" @close="emit('close')">
    <form method="dialog" novalidate @submit.prevent="save">
      <header>
        <h2 id="editor-title">{{ course ? '修改课程' : '添加课程' }}</h2>
        <button type="button" class="icon-btn" aria-label="关闭" @click="dialog?.close()">
          <AppIcon name="close" />
        </button>
      </header>

      <div class="row two">
        <label>
          <span>课程名</span>
          <input v-model="draft.name" type="text" maxlength="60" required autofocus :aria-invalid="!!shown('name')" />
          <small v-if="shown('name')" class="err">{{ shown('name') }}</small>
        </label>
        <label>
          <span>教师</span>
          <input v-model="draft.teacher" type="text" maxlength="60" placeholder="可以不填" />
        </label>
      </div>

      <h3>上课时间</h3>
      <p v-if="shown('slots')" class="err">{{ shown('slots') }}</p>
      <ol class="slots">
        <li v-for="(slot, i) in draft.slots" :key="slot.key" class="slot">
          <div class="row three">
            <label>
              <span>星期</span>
              <select v-model.number="slot.weekday" :aria-invalid="!!shown(`slots.${i}.weekday`)">
                <option v-for="d in 7" :key="d" :value="d">{{ WEEKDAY_SHORT[d] }}</option>
              </select>
            </label>
            <label>
              <span>节次</span>
              <span class="period-pick">
                <select v-model.number="slot.startPeriod" aria-label="从第几节" @change="onStartChange(slot)">
                  <option v-for="p in PERIOD_OPTIONS" :key="p" :value="p">第 {{ p }} 节</option>
                </select>
                <span aria-hidden="true">到</span>
                <select v-model.number="slot.endPeriod" aria-label="到第几节">
                  <option v-for="p in PERIOD_OPTIONS" :key="p" :value="p" :disabled="p < slot.startPeriod">第 {{ p }} 节</option>
                </select>
              </span>
              <small class="hint">{{ timeOf(slot) }}</small>
              <small v-if="shown(`slots.${i}.period`)" class="err">{{ shown(`slots.${i}.period`) }}</small>
            </label>
            <label>
              <span>教室</span>
              <input v-model="slot.room" type="text" maxlength="40" placeholder="如 A203" />
            </label>
          </div>
          <label class="weeks-field">
            <span>周次</span>
            <input
              v-model="slot.weeksText"
              type="text"
              placeholder="如 1-16周、1-15周(单)、1-8,10-16周"
              :aria-invalid="!!shown(`slots.${i}.weeksText`)"
              data-smoke="weeks-input"
            />
            <small v-if="shown(`slots.${i}.weeksText`)" class="err">{{ shown(`slots.${i}.weeksText`) }}</small>
          </label>
          <WeekBoxes
            :model-value="weeksBits(slot.weeksText)"
            :current="currentWeek"
            :label="`第 ${i + 1} 个上课时间的上课周`"
            @update:model-value="setBits(slot, $event)"
          />
          <button
            v-if="draft.slots.length > 1"
            type="button"
            class="btn small remove"
            @click="draft.slots.splice(i, 1)"
          >
            去掉这个上课时间
          </button>
        </li>
      </ol>
      <button
        type="button"
        class="btn small"
        @click="draft.slots.push(blankSlot(draft.slots.at(-1)?.weekday, draft.slots.at(-1)?.startPeriod))"
      >
        <AppIcon name="plus" />再加一个上课时间
      </button>

      <p v-if="saveError" class="err" role="alert">{{ saveError }}</p>

      <footer>
        <button v-if="course" type="button" class="btn danger" @click="remove">
          {{ confirmingDelete ? '真的删掉这门课' : '删除课程' }}
        </button>
        <span class="spacer"></span>
        <button type="button" class="btn" @click="dialog?.close()">取消</button>
        <button type="submit" class="btn leaf" :disabled="saving || (tried && errors.length > 0)" :aria-busy="saving">
          保存
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.editor {
  width: min(680px, calc(100vw - 48px));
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
h3 {
  font-size: 15px;
  font-weight: 700;
  color: var(--ink-2);
  margin-top: 4px;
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

.row {
  display: grid;
  gap: 12px;
}
.row.two {
  grid-template-columns: 1fr 1fr;
}
.row.three {
  grid-template-columns: 96px minmax(0, 1fr) 140px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
label > span:first-child {
  font-size: 13px;
  color: var(--ink-2);
}
input,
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
input:focus-visible,
select:focus-visible {
  outline: 2px solid var(--moss);
  outline-offset: 0;
}
[aria-invalid='true'] {
  border-color: var(--bad);
}
.period-pick {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-2);
}
.period-pick select {
  flex: 1;
}
small {
  font-size: 12.5px;
}
.hint {
  color: var(--ink-3);
}
.err {
  color: var(--bad);
  font-size: 13px;
}

.slots {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.slot {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  background: var(--card);
  border: 1.5px solid var(--line);
  border-radius: 12px;
}
.slot input,
.slot select {
  background: var(--bg);
}
.remove {
  align-self: flex-start;
  color: var(--ink-2);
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
.btn.small {
  align-self: flex-start;
}
</style>
