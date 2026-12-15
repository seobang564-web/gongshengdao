<script setup lang="ts">
/**
 * 待办卡（开题 4.5 图 4、4.7）：今天的阶段按时间排，每行带勾选框。
 *   勾选 = 这一段做完了，剩余耗时扣掉这段；最后一段勾掉后弹「整个写完了吗」（FinishDialog）。
 *   过了结束时间还没勾 = 等待反馈：系统不当它做完，也不顺延；行里给「没做」（这段的时间回到排程队列）。
 *   勾错了可以再点一下撤销。
 * 卡片底部：等着回答「整个写完了吗」的任务、截止风险、今天放不下的、每日必做减量建议、截止标注。
 * 6 号分支：今天的临时活动按时间插在中间（可删）；和课程 / 作息 / 活动冲突的段标红——「暂不调整」留在原处的段
 * 有「重新安排」按钮。删活动、同意减量、重新安排都先出方案，会挪动安排就弹三行确认卡片（RescheduleCard）。
 * 以后桌面右上角的待办卡（23 号分支）可以直接用这个组件。
 */
import { computed, ref } from 'vue'
import { clockMin, spanText, type ReductionSuggestion, type TempEvent } from '@shared/schedule'
import { BLOCK_STATE_NAMES, blockState, deadlineText, minutesText, type TodoBlock } from '@shared/todo'
import { nowMinutes, today } from '../timetable'
import { notice, submitChange } from '../reschedule'
import { errorText } from '../timetable'
import { checkBlock, finishPrompt, skipBlock, todayView, todoError, uncheckBlock } from '../todo'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ add: [] }>()

const now = computed(() => ({ date: today.value, minute: nowMinutes.value }))
const view = computed(() => (todayView.value?.date === today.value ? todayView.value : null))

const rows = computed(() =>
  (view.value?.blocks ?? []).map((b) => ({ ...b, state: blockState(b, now.value), time: spanText([b.startMin, b.endMin]) })),
)
/** 时间线：段和临时活动按开始时间排在一起 */
type Item = { type: 'block'; key: string; start: number; row: (typeof rows.value)[number] } | { type: 'event'; key: string; start: number; event: TempEvent; time: string }
const items = computed<Item[]>(() =>
  [
    ...rows.value.map((r): Item => ({ type: 'block', key: `b${r.id}`, start: r.startMin, row: r })),
    ...(view.value?.events ?? []).map((x): Item => ({ type: 'event', key: `e${x.id}`, start: clockMin(x.start), event: x, time: `${x.start}–${x.end}` })),
  ].sort((a, b) => a.start - b.start || (a.type === 'event' ? -1 : 1)),
)
const doneCount = computed(() => rows.value.filter((r) => r.state === 'done').length)
const meta = computed(() => {
  const n = rows.value.length
  if (!n) return ''
  return doneCount.value === n ? `${n} 段全部完成` : `${n} 段 · 已完成 ${doneCount.value} 段`
})

/** 正在处理的那一行，防止连点 */
const busy = ref<number | null>(null)
async function run(id: number, fn: () => Promise<unknown>) {
  if (busy.value !== null) return
  busy.value = id
  try {
    await fn()
  } catch {
    // 原因已经放进 todoError，卡片顶上显示
  } finally {
    busy.value = null
  }
}
function toggle(r: TodoBlock & { state: string }) {
  void run(r.id, () => (r.state === 'done' ? uncheckBlock(r.id) : checkBlock(r.id)))
}

const REASON = { no_room: '空闲不够', no_contiguous: '没有够长的连续空档', overdue: '已经过了截止' } as const

/** 走重排确认：出方案，要挪就弹卡片；出错（比如这段已经不在了）放进 todoError */
async function propose(key: number, change: Parameters<typeof submitChange>[0]) {
  await run(key, async () => {
    try {
      await submitChange(change)
    } catch (e) {
      todoError.value = errorText(e)
    }
  })
}
function agree(s: ReductionSuggestion) {
  void propose(-s.taskId, { kind: 'reduce_daily', taskId: s.taskId, date: s.date, minutes: s.to })
}
/** 删活动要点两下：第一下变成「确定删除」 */
const confirmingEvent = ref<number | null>(null)
function removeEvent(x: TempEvent) {
  if (confirmingEvent.value !== x.id) {
    confirmingEvent.value = x.id
    return
  }
  confirmingEvent.value = null
  void propose(-100000 - x.id, { kind: 'remove_event', id: x.id })
}
const hasNotes = computed(() => {
  const v = view.value
  return !!v && (v.confirm.length || v.risks.length || v.unplaced.length || v.suggestions.length || v.reductions.length)
})
</script>

<template>
  <section class="card todo-card" aria-labelledby="todo-card-title" data-smoke="todo-card">
    <header>
      <h3 id="todo-card-title">今天的安排</h3>
      <span class="meta">{{ meta }}</span>
    </header>

    <p v-if="todoError" class="err" role="alert">{{ todoError }}</p>
    <p v-if="notice" class="notice" role="status" data-smoke="reschedule-notice">{{ notice }}</p>

    <ol v-if="items.length" class="rows">
      <template v-for="it in items" :key="it.key">
      <li v-if="it.type === 'event'" class="row event" data-smoke="todo-event">
        <span class="tick" aria-hidden="true"><AppIcon name="clock" /></span>
        <time>{{ it.time }}</time>
        <span class="what">
          <span class="title">{{ it.event.title }}</span>
          <small>临时活动</small>
        </span>
        <span></span>
        <button
          type="button"
          class="btn small"
          :class="{ danger: confirmingEvent === it.event.id }"
          :disabled="busy !== null"
          data-smoke="todo-event-remove"
          @click="removeEvent(it.event)"
          @blur="confirmingEvent === it.event.id && (confirmingEvent = null)"
        >
          {{ confirmingEvent === it.event.id ? '确定删除' : '删除' }}
        </button>
      </li>
      <li v-else class="row" :class="[it.row.state, it.row.kind, { clash: it.row.conflict && it.row.state !== 'done' }]" data-smoke="todo-row">
        <label class="tick">
          <input
            type="checkbox"
            :checked="it.row.state === 'done'"
            :disabled="busy !== null"
            :aria-label="`${it.row.state === 'done' ? '撤销勾选' : '勾掉'} ${it.row.time} ${it.row.title}`"
            @change="toggle(it.row)"
          />
          <span class="box" aria-hidden="true"><AppIcon name="check" /></span>
        </label>
        <time>{{ it.row.time }}</time>
        <span class="what">
          <span class="dot" aria-hidden="true"></span>
          <span class="title">{{ it.row.title }}</span>
          <small v-if="it.row.count > 1">第 {{ it.row.index }} 段 / 共 {{ it.row.count }} 段</small>
          <small v-if="it.row.conflict && it.row.state !== 'done'" class="clash-with" data-smoke="todo-clash">和「{{ it.row.conflict }}」冲突</small>
        </span>
        <span v-if="it.row.state === 'running' || it.row.state === 'awaiting'" class="state" :class="it.row.state">{{ BLOCK_STATE_NAMES[it.row.state] }}</span>
        <span v-else></span>
        <button v-if="it.row.state === 'awaiting'" type="button" class="btn small" :disabled="busy !== null" @click="run(it.row.id, () => skipBlock(it.row.id))">
          没做
        </button>
        <button
          v-else-if="it.row.conflict && it.row.pinned && it.row.state === 'upcoming'"
          type="button"
          class="btn small"
          :disabled="busy !== null"
          data-smoke="todo-resolve"
          @click="propose(it.row.id, { kind: 'resolve', blockIds: [it.row.id] })"
        >
          重新安排
        </button>
      </li>
      </template>
    </ol>
    <div v-else-if="view" class="empty">
      <p>今天没有安排。</p>
      <button type="button" class="btn small leaf" @click="emit('add')"><AppIcon name="plus" />添加任务</button>
    </div>
    <p v-else class="empty">正在读今天的安排…</p>

    <p v-if="rows.some((r) => r.state === 'awaiting')" class="hint">
      过了时间还没勾的显示「等待反馈」：做完了就勾上；没做就点「没做」，这段时间会重新排进后面的空档。
    </p>

    <div v-if="view && hasNotes" class="notes">
      <p v-for="c in view.confirm" :key="`c${c.taskId}`" class="note confirm" data-smoke="todo-confirm">
        <span>「{{ c.title }}」预计的时间用完了，整个写完了吗？</span>
        <button type="button" class="btn small leaf" @click="finishPrompt = { taskId: c.taskId, title: c.title }">回答</button>
      </p>
      <p v-for="r in view.risks" :key="`r${r.taskId}`" class="note risk">
        <AppIcon name="alert" />
        <span v-if="r.overdue">「{{ r.title }}」已经过了截止，还剩 {{ minutesText(r.remaining) }}。</span>
        <span v-else>「{{ r.title }}」按现在的安排，截止前还差 {{ minutesText(r.shortfall) }}排不进去。</span>
      </p>
      <p v-for="u in view.unplaced" :key="`u${u.taskId}`" class="note unplaced">
        <AppIcon name="alert" />
        <span>「{{ u.title }}」今天排不下 {{ minutesText(u.minutes) }}（{{ REASON[u.reason] }}）。</span>
      </p>
      <p v-for="s in view.suggestions" :key="`s${s.taskId}`" class="note suggest" data-smoke="todo-suggestion">
        <span>建议「{{ s.title }}」今天{{ s.to === 0 ? `先不做（原来 ${s.from} 分钟）` : `从 ${s.from} 分钟减到 ${s.to} 分钟` }}。</span>
        <button type="button" class="btn small" :disabled="busy !== null" data-smoke="todo-reduce" @click="agree(s)">看看建议</button>
      </p>
      <p v-for="d in view.reductions" :key="`d${d.taskId}`" class="note reduced">
        <span>「{{ d.title }}」今天已减到 {{ d.minutes }} 分钟。</span>
      </p>
    </div>

    <footer v-if="view?.deadlines.length" class="deadlines">
      <span v-for="d in view.deadlines" :key="d.taskId">{{ d.title }} {{ deadlineText(d.deadline, now) }}</span>
    </footer>
  </section>
</template>

<style scoped>
.todo-card {
  padding: 14px 18px 16px;
  container-type: inline-size;
}
header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
header h3 {
  margin: 0;
}
.meta {
  font-size: 13.5px;
  color: var(--ink-2);
}
.notice {
  margin-top: 8px;
  font-size: 14px;
  color: var(--ok);
}
.err {
  margin-top: 8px;
  color: var(--bad);
  font-size: 14px;
}

.rows {
  list-style: none;
  margin-top: 6px;
}
.row {
  display: grid;
  grid-template-columns: 34px 112px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  min-height: 54px;
  padding: 4px 0;
  animation: rise 0.4s var(--ease-out) both;
  animation-delay: calc((sibling-index() - 1) * 40ms);
}
.row + .row {
  border-top: 1px solid var(--line);
}

/* —— 勾选框：原生 checkbox 盖在画的方框上，键盘、读屏照常用 —— */
.tick {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
}
.tick input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.box {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  color: transparent;
  border: 2px solid var(--line-strong);
  border-radius: 7px;
  background: var(--bg);
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease,
    transform 0.25s var(--ease-spring);
}
.box .icon {
  width: 17px;
  height: 17px;
  stroke-width: 2.6;
}
.tick input:focus-visible + .box {
  outline: 2px solid var(--moss);
  outline-offset: 2px;
}
.tick:hover .box {
  border-color: var(--leaf-line);
  transform: scale(1.06);
}
.done .box {
  color: var(--leaf-ink);
  background: var(--leaf);
  border-color: var(--leaf-line);
  animation: pop 0.35s var(--ease-spring);
}
.awaiting .box {
  border-color: var(--warn);
}

time {
  font-size: 17px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.what {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--dot-task);
}
.homework .dot {
  background: var(--dot-homework);
}
.flexible .dot {
  background: var(--plant);
}
.title {
  font-size: 17px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.what small {
  flex: none;
  font-size: 12.5px;
  color: var(--ink-2);
}
.done time,
.done .title {
  color: var(--ink-3);
  text-decoration: line-through;
  text-decoration-thickness: 1.5px;
}
.state {
  font-size: 12.5px;
  font-weight: 600;
  padding: 0 8px;
  line-height: 1.7;
  border: 1px solid currentColor;
  border-radius: 99px;
  white-space: nowrap;
}
.state.running {
  color: var(--ok);
}
.state.awaiting {
  color: var(--warn);
}

.empty {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 0 4px;
  color: var(--ink-2);
}
.hint {
  margin-top: 6px;
  font-size: 13px;
  color: var(--ink-2);
}

.notes {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1.5px dashed var(--line-strong);
}
.note {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}
.note > span {
  flex: 1;
}
.note .icon {
  flex: none;
  width: 18px;
  height: 18px;
}
.risk,
.unplaced {
  color: var(--warn);
}
.risk span,
.unplaced span {
  color: var(--ink);
}
.reduced {
  color: var(--ink-2);
}

.deadlines {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-2);
}

/* —— 临时活动：不能勾，左边是时钟 —— */
.event .tick {
  color: var(--ink-2);
}
.event .tick .icon {
  width: 20px;
  height: 20px;
}
.event time,
.event .title {
  color: var(--ink-2);
}
/* —— 冲突的段：标红（开题 4.6「暂不调整」） —— */
.clash time,
.clash .title {
  color: var(--bad);
}
.clash .box {
  border-color: var(--bad);
}
.what small.clash-with {
  color: var(--bad);
  font-weight: 600;
}
.btn.danger {
  color: var(--bad);
  border-color: var(--bad);
}

@keyframes pop {
  40% {
    transform: scale(1.18);
  }
}

/* 窄的时候（桌面右上角的卡片约 360 px）：时间列收窄，「第几段」换到名字下面，名字不被挤成一个字（Windows 12-15 复测） */
@container (max-width: 420px) {
  .row {
    grid-template-columns: 30px auto minmax(0, 1fr) auto auto;
    gap: 6px;
  }
  time,
  .title {
    font-size: 15.5px;
  }
  .what {
    flex-wrap: wrap;
    column-gap: 6px;
    row-gap: 0;
  }
  .what .title {
    flex: 1 1 0;
    min-width: 0;
  }
  .what small {
    flex-basis: 100%;
    padding-left: 16px;
  }
}
</style>
