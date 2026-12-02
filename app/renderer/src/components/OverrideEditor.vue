<script setup lang="ts">
/**
 * 添加一条调课：停课、改时间、改教室、补课。
 * 停课 / 改时间 / 改教室：先选原来上课的日期，再从那天按课表的课里挑一节；补课：选课程、日期、节次。
 * 一边填一边用 planOverride（和主进程写库前同一套检查）算出错误、一句话描述和撞课警告；撞课只提醒、不拦。
 * 用原生 <dialog>，和课程录入弹窗一样。
 * 保存（6 号分支）：不直接写库，先向主进程要重排方案（调课可能挪动已有安排，开题 4.6），交给页面去确认或直接生效。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  OVERRIDE_ACTIONS,
  OVERRIDE_ACTION_NAMES,
  coursesOnDate,
  dayText,
  planOverride,
  slotTime,
  type OverrideAction,
  type OverrideInput,
  type TimetableSource,
} from '@shared/timetable'
import type { Proposal } from '@shared/reschedule'
import { proposeChange } from '../reschedule'
import { errorText, today } from '../timetable'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ source: TimetableSource }>()
/** proposed：方案出来了（页面交给 present），表单随后关掉 */
const emit = defineEmits<{ proposed: [proposal: Proposal]; close: [] }>()

const ACTION_HINT: Record<OverrideAction, string> = {
  cancel: '这一次不上，原课表不动',
  move: '换到别的时间（可以换一天），可以顺带换教室',
  room: '时间不变，换个教室',
  makeup: '课表上没有的一次课',
}

const draft = reactive({
  action: 'cancel' as OverrideAction,
  date: today.value,
  slotId: null as number | null,
  courseId: (props.source.courses[0]?.id ?? null) as number | null,
  newDate: today.value,
  newStart: 1,
  newEnd: 2,
  newRoom: '',
  note: '',
})

const periodOptions = computed(() => props.source.periods.map((p) => p.period))

/** 这天按原课表有哪些课（不看已有调课：调课总是针对原来的那节） */
const lessons = computed(() =>
  draft.date ? coursesOnDate(draft.date, { ...props.source, overrides: [] }).courses.filter((c) => c.slotId !== null) : [],
)
const chosen = computed(() => lessons.value.find((c) => c.slotId === draft.slotId) ?? null)

// 换了日期：原来选的那节不在这天了就换成第一节
watch(
  lessons,
  (list) => {
    if (!list.some((c) => c.slotId === draft.slotId)) draft.slotId = list[0]?.slotId ?? null
  },
  { immediate: true },
)
// 选了一节课：改时间默认还是这天、这几节，教室框提示原教室
watch(
  () => [draft.slotId, draft.action, draft.date] as const,
  () => {
    if (draft.action === 'move' && chosen.value) {
      draft.newDate = draft.date
      draft.newStart = chosen.value.startPeriod
      draft.newEnd = chosen.value.endPeriod
    }
  },
)

const input = computed<OverrideInput>(() => ({
  action: draft.action,
  date: draft.date,
  slotId: draft.slotId,
  courseId: draft.courseId,
  newDate: draft.newDate,
  newStart: draft.newStart,
  newEnd: draft.newEnd,
  newRoom: draft.newRoom,
  note: draft.note,
}))
const plan = computed(() => planOverride(input.value, props.source))
const errorAt = (where: string) => plan.value.errors.find((e) => e.where === where)?.message
const tried = ref(false)
const shown = (where: string) => (tried.value ? errorAt(where) : undefined)
/**
 * 不属于某个输入框的错误。选课、日期上的错（「这节课这天已经有一条调课」「日期不在学期里」）不是打字打一半，马上显示；
 * 其他等点过一次保存再显示。
 */
const generalError = computed(
  () =>
    plan.value.errors.find((e) => !['period', 'newRoom', 'note'].includes(e.where) && (tried.value || ['slotId', 'date', 'newDate'].includes(e.where)))
      ?.message,
)
/** 这天哪些课已经有调课了（下拉框里标出来） */
function hasOverride(slotId: number | null): boolean {
  return (props.source.overrides ?? []).some((o) => o.slotId === slotId && o.date === draft.date)
}

const clashText = computed(() =>
  plan.value.clashes.map(({ a, b }) => `${dayText(plan.value.days.find((d) => d.after.courses.includes(a))?.date ?? draft.date)}：${a.name} ${a.start}–${a.end} 和 ${b.name} ${b.start}–${b.end} 时间重叠`),
)

function timeOf(start: number, end: number): string {
  try {
    const t = slotTime(props.source.periods, start, end)
    return `${t.start}–${t.end}`
  } catch {
    return ''
  }
}
function onStartChange() {
  if (draft.newEnd < draft.newStart) draft.newEnd = draft.newStart
}

const saving = ref(false)
const saveError = ref<string | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

async function save() {
  tried.value = true
  saveError.value = null
  if (plan.value.errors.length) return
  saving.value = true
  try {
    const p = await proposeChange({ kind: 'add_override', override: input.value as OverrideInput })
    emit('proposed', p)
    dialog.value?.close()
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="editor" aria-labelledby="override-title" @close="emit('close')">
    <form method="dialog" novalidate @submit.prevent="save">
      <header>
        <h2 id="override-title">添加调课</h2>
        <button type="button" class="icon-btn" aria-label="关闭" @click="dialog?.close()">
          <AppIcon name="close" />
        </button>
      </header>

      <fieldset class="actions-pick">
        <legend>怎么调</legend>
        <label v-for="a in OVERRIDE_ACTIONS" :key="a" :class="{ on: draft.action === a }">
          <input v-model="draft.action" type="radio" name="override-action" :value="a" />
          <strong>{{ OVERRIDE_ACTION_NAMES[a] }}</strong>
          <small>{{ ACTION_HINT[a] }}</small>
        </label>
      </fieldset>

      <!-- 停课 / 改时间 / 改教室：原来的那节课 -->
      <template v-if="draft.action !== 'makeup'">
        <div class="row date-lesson">
          <label>
            <span>原来上课的日期</span>
            <input v-model="draft.date" type="date" required data-smoke="override-date" />
          </label>
          <label>
            <span>哪节课</span>
            <select v-model.number="draft.slotId" :disabled="lessons.length === 0" :aria-invalid="!!shown('slotId')">
              <option v-for="c in lessons" :key="c.slotId!" :value="c.slotId">
                {{ c.start }}–{{ c.end }} {{ c.name }}{{ c.room ? ` · ${c.room}` : '' }}{{ hasOverride(c.slotId) ? '（这天已有调课）' : '' }}
              </option>
            </select>
            <small v-if="draft.date && lessons.length === 0" class="hint">按课表，{{ dayText(draft.date) }}没有课</small>
          </label>
        </div>
      </template>

      <!-- 补课：哪门课、哪天 -->
      <div v-else class="row date-lesson">
        <label>
          <span>补课日期</span>
          <input v-model="draft.date" type="date" required />
        </label>
        <label>
          <span>补哪门课</span>
          <select v-model.number="draft.courseId" :aria-invalid="!!shown('courseId')">
            <option v-for="c in source.courses" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
      </div>

      <!-- 新时间 -->
      <div v-if="draft.action === 'move' || draft.action === 'makeup'" class="row time-room">
        <label v-if="draft.action === 'move'">
          <span>调到哪天</span>
          <input v-model="draft.newDate" type="date" required :aria-invalid="!!shown('newDate')" />
          <small v-if="shown('newDate')" class="err">{{ shown('newDate') }}</small>
        </label>
        <label>
          <span>节次</span>
          <span class="period-pick">
            <select v-model.number="draft.newStart" aria-label="从第几节" @change="onStartChange">
              <option v-for="p in periodOptions" :key="p" :value="p">第 {{ p }} 节</option>
            </select>
            <span aria-hidden="true">到</span>
            <select v-model.number="draft.newEnd" aria-label="到第几节">
              <option v-for="p in periodOptions" :key="p" :value="p" :disabled="p < draft.newStart">第 {{ p }} 节</option>
            </select>
          </span>
          <small class="hint">{{ timeOf(draft.newStart, draft.newEnd) }}</small>
          <small v-if="shown('period')" class="err">{{ shown('period') }}</small>
        </label>
        <label>
          <span>{{ draft.action === 'move' ? '新教室（不填 = 不变）' : '教室' }}</span>
          <input
            v-model="draft.newRoom"
            type="text"
            maxlength="40"
            :placeholder="draft.action === 'move' ? chosen?.room || '可以不填' : '可以不填'"
          />
        </label>
      </div>

      <label v-if="draft.action === 'room'">
        <span>新教室<template v-if="chosen?.room">（原来 {{ chosen.room }}）</template></span>
        <input v-model="draft.newRoom" type="text" maxlength="40" placeholder="如 B201" :aria-invalid="!!shown('newRoom')" />
        <small v-if="shown('newRoom')" class="err">{{ shown('newRoom') }}</small>
      </label>

      <label>
        <span>备注</span>
        <input v-model="draft.note" type="text" maxlength="60" placeholder="可以不填，如：老师出差" />
        <small v-if="shown('note')" class="err">{{ shown('note') }}</small>
      </label>

      <div class="preview" aria-live="polite">
        <p v-if="plan.summary" class="summary">
          <span class="badge" :class="draft.action">{{ OVERRIDE_ACTION_NAMES[draft.action] }}</span>{{ plan.summary }}
        </p>
        <p v-else-if="!generalError" class="hint">填好以后这里会显示调课的结果。</p>
        <p v-for="t in clashText" :key="t" class="warn">⚠ {{ t }}（可以照样保存）</p>
        <p v-if="generalError" class="err" role="alert">{{ generalError }}</p>
      </div>

      <p v-if="saveError" class="err" role="alert">{{ saveError }}</p>

      <footer>
        <span class="spacer"></span>
        <button type="button" class="btn" @click="dialog?.close()">取消</button>
        <button type="submit" class="btn leaf" :disabled="saving || (tried && plan.errors.length > 0)" :aria-busy="saving">
          保存
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.editor {
  width: min(640px, calc(100vw - 48px));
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

.actions-pick {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  border: 0;
  padding: 0;
  margin: 0;
}
.actions-pick legend {
  font-size: 13px;
  color: var(--ink-2);
  margin-bottom: 4px;
}
.actions-pick label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  background: var(--card);
  border: 1.5px solid var(--line-strong);
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}
.actions-pick label.on {
  background: var(--leaf);
  border-color: var(--leaf-line);
  color: var(--leaf-ink);
}
.actions-pick label:has(input:focus-visible) {
  outline: 2px solid var(--moss);
}
.actions-pick input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.actions-pick strong {
  font-size: 15px;
}
.actions-pick small {
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.3;
}
.actions-pick label.on small {
  color: inherit;
  opacity: 0.8;
}

.row {
  display: grid;
  gap: 12px;
}
.date-lesson {
  grid-template-columns: 180px minmax(0, 1fr);
}
.time-room {
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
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
  font-size: 13px;
}
.err {
  color: var(--bad);
  font-size: 13px;
}
.warn {
  color: var(--warn);
  font-size: 13.5px;
}

.preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  background: var(--card);
  border: 1.5px dashed var(--line-strong);
  border-radius: 10px;
  min-height: 44px;
}
.summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}

footer {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.spacer {
  flex: 1;
}
</style>
