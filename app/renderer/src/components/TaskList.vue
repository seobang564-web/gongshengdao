<script setup lang="ts">
/**
 * 任务列表：全部任务按类别分组，可以只看进行中 / 已完成。
 * 每项显示剩余 / 预计、截止、下一段什么时候、等待反馈几段、截止风险；点开修改（删除在修改框里）。
 * 作业和可调整活动可以「标记完成」（提前写完了）；剩余扣到 0 还没回答的显示「待确认」，点它回答「整个写完了吗」。
 */
import { computed, ref } from 'vue'
import { TASK_KINDS } from '@shared/events'
import { spanText, type Task } from '@shared/schedule'
import { TASK_KIND_NAMES, deadlineText, minutesText, relativeDay, type TaskSummary } from '@shared/todo'
import { nowMinutes, today } from '../timetable'
import { finishPrompt, finishTask, taskSummaries, todoError } from '../todo'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ edit: [task: Task]; add: [] }>()

const filter = ref<'active' | 'done'>('active')
const now = computed(() => ({ date: today.value, minute: nowMinutes.value }))

const shown = computed(() =>
  taskSummaries.value.filter((s) => (filter.value === 'active' ? s.task.status === 'active' : s.task.status !== 'active')),
)
const groups = computed(() =>
  TASK_KINDS.map((kind) => ({
    kind,
    items: shown.value
      .filter((s) => s.task.kind === kind)
      .sort((a, b) =>
        kind === 'homework'
          ? `${a.task.deadline!.date} ${a.task.deadline!.time}`.localeCompare(`${b.task.deadline!.date} ${b.task.deadline!.time}`) || a.task.id - b.task.id
          : a.task.id - b.task.id,
      ),
  })).filter((g) => g.items.length),
)
const counts = computed(() => ({
  active: taskSummaries.value.filter((s) => s.task.status === 'active').length,
  done: taskSummaries.value.filter((s) => s.task.status !== 'active').length,
}))

function progress(s: TaskSummary): string {
  const t = s.task
  if (t.kind === 'daily') {
    const days = t.weekdays === 127 ? '每天' : '每周部分天'
    return `${days} ${t.estimateMin} 分钟 · 今天做了 ${s.doneMin} 分钟`
  }
  if (t.status !== 'active') return `预计 ${minutesText(t.estimateMin)}`
  return `还剩 ${minutesText(t.remainingMin)} / 预计 ${minutesText(t.estimateMin)}`
}
function nextText(s: TaskSummary): string | null {
  if (!s.next || s.task.status !== 'active') return null
  return `下一段 ${relativeDay(s.next.date, today.value)} ${spanText([s.next.startMin, s.next.endMin])}`
}

const busy = ref<number | null>(null)
async function markDone(s: TaskSummary) {
  busy.value = s.task.id
  try {
    await finishTask(s.task.id, { done: true })
  } catch {
    // todoError 里有原因
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="task-list" data-smoke="task-list">
    <div class="filter" role="tablist" aria-label="看哪些任务">
      <button type="button" role="tab" :aria-selected="filter === 'active'" :class="{ on: filter === 'active' }" @click="filter = 'active'">
        进行中 <span>{{ counts.active }}</span>
      </button>
      <button type="button" role="tab" :aria-selected="filter === 'done'" :class="{ on: filter === 'done' }" @click="filter = 'done'">
        已完成 <span>{{ counts.done }}</span>
      </button>
    </div>

    <p v-if="todoError" class="err" role="alert">{{ todoError }}</p>

    <section v-for="g in groups" :key="g.kind" class="group">
      <h3>{{ TASK_KIND_NAMES[g.kind] }}</h3>
      <ul>
        <li v-for="s in g.items" :key="s.task.id" class="item card" :class="[g.kind, { finished: s.task.status !== 'active' }]">
          <button type="button" class="main" :aria-label="`修改 ${s.task.title}`" @click="emit('edit', s.task)">
            <span class="dot" aria-hidden="true"></span>
            <span class="body">
              <span class="title">{{ s.task.title }}</span>
              <span class="meta">
                <span>{{ progress(s) }}</span>
                <span v-if="s.task.deadline">{{ deadlineText(s.task.deadline, now) }}</span>
                <span v-if="nextText(s)">{{ nextText(s) }}</span>
              </span>
            </span>
          </button>
          <span class="flags">
            <span v-if="s.awaiting" class="flag warn">等待反馈 {{ s.awaiting }} 段</span>
            <span v-if="s.shortfall > 0" class="flag warn"><AppIcon name="alert" />截止前差 {{ s.shortfall }} 分钟</span>
            <button v-if="s.confirm" type="button" class="flag ask" @click="finishPrompt = { taskId: s.task.id, title: s.task.title }">
              待确认：写完了吗？
            </button>
            <button
              v-else-if="s.task.status === 'active' && s.task.kind !== 'daily'"
              type="button"
              class="btn small"
              :disabled="busy !== null"
              @click="markDone(s)"
            >
              标记完成
            </button>
          </span>
        </li>
      </ul>
    </section>

    <div v-if="!groups.length" class="empty card">
      <p>{{ filter === 'active' ? '还没有进行中的任务。' : '还没有完成的任务。' }}</p>
      <button v-if="filter === 'active'" type="button" class="btn small leaf" @click="emit('add')"><AppIcon name="plus" />添加任务</button>
    </div>
  </div>
</template>

<style scoped>
.filter {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  margin-bottom: 12px;
  border: 1.5px solid var(--line-strong);
  border-radius: 10px;
  background: var(--card);
}
.filter button {
  height: 30px;
  padding: 0 14px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-2);
  background: none;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
}
.filter button.on {
  color: var(--leaf-ink);
  background: var(--leaf);
}
.filter span {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}
.err {
  color: var(--bad);
  margin-bottom: 8px;
}
.group + .group {
  margin-top: 14px;
}
.group h3 {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-2);
  margin: 0 0 6px 4px;
}
.group ul {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  animation: rise 0.4s var(--ease-out) both;
  animation-delay: calc((sibling-index() - 1) * 40ms);
}
.card + .card {
  margin-top: 0;
}
.main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  background: none;
  border: 0;
  cursor: pointer;
}
.dot {
  flex: none;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--dot-task);
}
.homework .dot {
  background: var(--dot-homework);
}
.flexible .dot {
  background: var(--plant);
}
.body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.title {
  font-size: 16.5px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.main:hover .title {
  text-decoration: underline;
  text-decoration-color: var(--leaf-line);
  text-underline-offset: 3px;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 12px;
  font-size: 13px;
  color: var(--ink-2);
}
.finished .title {
  color: var(--ink-3);
  text-decoration: line-through;
}
.flags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.flag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  padding: 0 8px;
  line-height: 1.8;
  border: 1px solid currentColor;
  border-radius: 99px;
  background: none;
  white-space: nowrap;
}
.flag .icon {
  width: 14px;
  height: 14px;
}
.flag.warn {
  color: var(--warn);
}
.flag.ask {
  color: var(--ok);
  cursor: pointer;
}
.empty {
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--ink-2);
}
</style>
