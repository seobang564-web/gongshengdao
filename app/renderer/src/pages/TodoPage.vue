<script setup lang="ts">
/**
 * 今日待办（5 号分支）：两个标签——「今天」是待办卡，「全部任务」是任务列表；右上角添加任务。
 * 录入、修改、删除、勾选以后主进程自动重排（只动当前时刻之后，已勾选、已开始的段不变）。
 * 「添加临时活动」（6 号分支，开题 4.6）：会挪动已有安排时先弹三行确认卡片，确认才改；「今天」标签下面列出以后几天的活动。
 * 顶上的提醒条（7 号分支）：上课、阶段开始、问进度、截止风险，可以点「知道了」「暂停」。
 * 全部在本机，断网也能用（SPEC-0-4）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import type { Proposal } from '@shared/reschedule'
import type { TempEvent } from '@shared/schedule'
import { addDays, dayText } from '@shared/timetable'
import { useRoute } from 'vue-router'
import type { Task } from '@shared/schedule'
import { WEEKDAY_NAMES, shortDate, weekdayOf } from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import FinishDialog from '../components/FinishDialog.vue'
import LeafSprig from '../components/LeafSprig.vue'
import ReminderBar from '../components/ReminderBar.vue'
import EventEditor from '../components/EventEditor.vue'
import TaskEditor from '../components/TaskEditor.vue'
import TaskList from '../components/TaskList.vue'
import TodoCard from '../components/TodoCard.vue'
import { present, submitChange } from '../reschedule'
import { errorText, today } from '../timetable'
import { ensureTodo, finishPrompt, reloadTodo, todayView, todoError } from '../todo'

onMounted(() => void ensureTodo().then(reloadTodo))

const route = useRoute()
const tab = computed(() => (route.params.tab === 'tasks' ? 'tasks' : 'today'))
const sub = computed(() => `${shortDate(today.value)} · ${WEEKDAY_NAMES[weekdayOf(today.value)]}`)

/** 弹窗：undefined = 关着，null = 新建，Task = 修改 */
const editing = ref<Task | null | undefined>(undefined)
const addingEvent = ref(false)

/** 方案出来了：不用挪就直接加上，要挪就弹确认卡片（结果的一句话由 reschedule.ts 放进待办卡顶上） */
async function onProposed(p: Proposal) {
  try {
    await present(p)
  } catch (e) {
    todoError.value = errorText(e)
  }
}

// 以后几天的临时活动（今天的在待办卡里）；待办一重读就跟着重读
const upcoming = ref<TempEvent[]>([])
async function loadUpcoming() {
  try {
    upcoming.value = await window.gsd.invoke('event:list', { from: addDays(today.value, 1) })
  } catch {
    upcoming.value = []
  }
}
watch([todayView, today], () => void loadUpcoming(), { immediate: true })
const confirming = ref<number | null>(null)
async function removeUpcoming(x: TempEvent) {
  if (confirming.value !== x.id) {
    confirming.value = x.id
    return
  }
  confirming.value = null
  try {
    await submitChange({ kind: 'remove_event', id: x.id })
  } catch (e) {
    todoError.value = errorText(e)
  }
}
</script>

<template>
  <section class="page todo">
    <header class="page-head">
      <div class="page-title">
        <LeafSprig />
        <div>
          <h1 tabindex="-1">今日待办</h1>
          <p class="sub">{{ sub }}</p>
        </div>
      </div>
      <div class="actions">
        <button type="button" class="btn" data-smoke="event-add" @click="addingEvent = true"><AppIcon name="clock" />添加临时活动</button>
        <button type="button" class="btn leaf" data-smoke="todo-add" @click="editing = null"><AppIcon name="plus" />添加任务</button>
      </div>
    </header>

    <ReminderBar />

    <nav class="tabs" aria-label="待办">
      <RouterLink to="/todo" :class="{ on: tab === 'today' }" :aria-current="tab === 'today' ? 'page' : undefined">今天</RouterLink>
      <RouterLink to="/todo/tasks" :class="{ on: tab === 'tasks' }" :aria-current="tab === 'tasks' ? 'page' : undefined">全部任务</RouterLink>
    </nav>

    <template v-if="tab === 'today'">
      <TodoCard class="rise" @add="editing = null" />
      <section v-if="upcoming.length" class="card rise upcoming" aria-labelledby="upcoming-title" data-smoke="upcoming-events">
        <h3 id="upcoming-title">以后几天的临时活动</h3>
        <ul>
          <li v-for="x in upcoming" :key="x.id">
            <time>{{ dayText(x.date) }} {{ x.start }}–{{ x.end }}</time>
            <span class="what">{{ x.title }}</span>
            <button
              type="button"
              class="btn small"
              :class="{ danger: confirming === x.id }"
              @click="removeUpcoming(x)"
              @blur="confirming === x.id && (confirming = null)"
            >
              {{ confirming === x.id ? '确定删除' : '删除' }}
            </button>
          </li>
        </ul>
      </section>
    </template>
    <TaskList v-else @edit="editing = $event" @add="editing = null" />

    <TaskEditor v-if="editing !== undefined" :task="editing" @saved="editing = undefined" @deleted="editing = undefined" @close="editing = undefined" />
    <EventEditor v-if="addingEvent" @proposed="onProposed" @close="addingEvent = false" />
    <FinishDialog v-if="finishPrompt" :key="finishPrompt.taskId" v-bind="finishPrompt" @close="finishPrompt = null" />
  </section>
</template>

<style scoped>
.actions {
  display: flex;
  gap: 10px;
}
.upcoming {
  margin-top: 14px;
  padding: 14px 18px;
}
.upcoming h3 {
  margin: 0 0 6px;
  font-size: 16px;
}
.upcoming ul {
  list-style: none;
}
.upcoming li {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 44px;
}
.upcoming li + li {
  border-top: 1px solid var(--line);
}
.upcoming time {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.upcoming .what {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.btn.danger {
  color: var(--bad);
  border-color: var(--bad);
}
.tabs {
  display: flex;
  gap: 22px;
  margin: -4px 0 12px 10px;
  border-bottom: 1px solid var(--line);
}
.tabs a {
  position: relative;
  padding: 4px 2px 8px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink-2);
  text-decoration: none;
}
.tabs a.on {
  color: var(--ink);
}
.tabs a.on::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 3px;
  border-radius: 3px;
  background: var(--moss);
}
</style>
