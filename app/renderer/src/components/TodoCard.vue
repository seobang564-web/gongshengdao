<script setup lang="ts">
/**
 * 待办卡（开题 4.5 图 4、4.7）：今天的阶段按时间排，每行带勾选框。
 *   勾选 = 这一段做完了，剩余耗时扣掉这段；最后一段勾掉后弹「整个写完了吗」（FinishDialog）。
 *   过了结束时间还没勾 = 等待反馈：系统不当它做完，也不顺延；行里给「没做」（这段的时间回到排程队列）。
 *   勾错了可以再点一下撤销。
 * 卡片底部：等着回答「整个写完了吗」的任务、截止风险、今天放不下的、每日必做减量建议（点「同意」才生效）、截止标注。
 * 以后桌面右上角的待办卡（23 号分支）可以直接用这个组件。
 */
import { computed, ref } from 'vue'
import { spanText, type ReductionSuggestion } from '@shared/schedule'
import { BLOCK_STATE_NAMES, blockState, deadlineText, minutesText, type TodoBlock } from '@shared/todo'
import { nowMinutes, today } from '../timetable'
import { acceptReduction, checkBlock, finishPrompt, skipBlock, todayView, todoError, uncheckBlock } from '../todo'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ add: [] }>()

const now = computed(() => ({ date: today.value, minute: nowMinutes.value }))
const view = computed(() => (todayView.value?.date === today.value ? todayView.value : null))

const rows = computed(() =>
  (view.value?.blocks ?? []).map((b) => ({ ...b, state: blockState(b, now.value), time: spanText([b.startMin, b.endMin]) })),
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

function agree(s: ReductionSuggestion) {
  void run(-s.taskId, () => acceptReduction({ taskId: s.taskId, date: s.date, minutes: s.to }))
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

    <ol v-if="rows.length" class="rows">
      <li v-for="r in rows" :key="r.id" class="row" :class="[r.state, r.kind]" data-smoke="todo-row">
        <label class="tick">
          <input
            type="checkbox"
            :checked="r.state === 'done'"
            :disabled="busy !== null"
            :aria-label="`${r.state === 'done' ? '撤销勾选' : '勾掉'} ${r.time} ${r.title}`"
            @change="toggle(r)"
          />
          <span class="box" aria-hidden="true"><AppIcon name="check" /></span>
        </label>
        <time>{{ r.time }}</time>
        <span class="what">
          <span class="dot" aria-hidden="true"></span>
          <span class="title">{{ r.title }}</span>
          <small v-if="r.count > 1">第 {{ r.index }} 段 / 共 {{ r.count }} 段</small>
        </span>
        <span v-if="r.state === 'running' || r.state === 'awaiting'" class="state" :class="r.state">{{ BLOCK_STATE_NAMES[r.state] }}</span>
        <button v-if="r.state === 'awaiting'" type="button" class="btn small" :disabled="busy !== null" @click="run(r.id, () => skipBlock(r.id))">
          没做
        </button>
      </li>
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
        <button type="button" class="btn small" :disabled="busy !== null" @click="agree(s)">同意</button>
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

@keyframes pop {
  40% {
    transform: scale(1.18);
  }
}
</style>
