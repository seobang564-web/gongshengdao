<script setup lang="ts">
/**
 * 今日待办（5 号分支）：两个标签——「今天」是待办卡，「全部任务」是任务列表；右上角添加任务。
 * 录入、修改、删除、勾选以后主进程自动重排（只动当前时刻之后，已勾选、已开始的段不变）。
 * 全部在本机，断网也能用（SPEC-0-4）。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import type { Task } from '@shared/schedule'
import { WEEKDAY_NAMES, shortDate, weekdayOf } from '@shared/timetable'
import AppIcon from '../components/AppIcon.vue'
import FinishDialog from '../components/FinishDialog.vue'
import LeafSprig from '../components/LeafSprig.vue'
import TaskEditor from '../components/TaskEditor.vue'
import TaskList from '../components/TaskList.vue'
import TodoCard from '../components/TodoCard.vue'
import { today } from '../timetable'
import { ensureTodo, finishPrompt, reloadTodo } from '../todo'

onMounted(() => void ensureTodo().then(reloadTodo))

const route = useRoute()
const tab = computed(() => (route.params.tab === 'tasks' ? 'tasks' : 'today'))
const sub = computed(() => `${shortDate(today.value)} · ${WEEKDAY_NAMES[weekdayOf(today.value)]}`)

/** 弹窗：undefined = 关着，null = 新建，Task = 修改 */
const editing = ref<Task | null | undefined>(undefined)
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
      <button type="button" class="btn leaf" data-smoke="todo-add" @click="editing = null"><AppIcon name="plus" />添加任务</button>
    </header>

    <nav class="tabs" aria-label="待办">
      <RouterLink to="/todo" :class="{ on: tab === 'today' }" :aria-current="tab === 'today' ? 'page' : undefined">今天</RouterLink>
      <RouterLink to="/todo/tasks" :class="{ on: tab === 'tasks' }" :aria-current="tab === 'tasks' ? 'page' : undefined">全部任务</RouterLink>
    </nav>

    <TodoCard v-if="tab === 'today'" class="rise" @add="editing = null" />
    <TaskList v-else @edit="editing = $event" @add="editing = null" />

    <TaskEditor v-if="editing !== undefined" :task="editing" @saved="editing = undefined" @deleted="editing = undefined" @close="editing = undefined" />
    <FinishDialog v-if="finishPrompt" :key="finishPrompt.taskId" v-bind="finishPrompt" @close="finishPrompt = null" />
  </section>
</template>

<style scoped>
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
