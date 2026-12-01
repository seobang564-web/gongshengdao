/**
 * 页面这一头的待办状态：待办页、首页「今日安排」、作息设置页共用一份。
 * 数据在主进程（数据库 + 排程），这里只缓存；每个操作做完都重读。另外每分钟、窗口拿回焦点、课表改了、
 * 收到 task_done 事件（以后聊天里说做完了也会发）时也重读——等待反馈这类状态是按时间推出来的。
 * 全部走本机 IPC，不联网（SPEC-0-4）。
 */
import { ref, watch } from 'vue'
import type { DailyReduction, TaskInput } from '@shared/schedule'
import type { FinishAnswer, TaskSummary, TodayView } from '@shared/todo'
import { errorText, timetableVersion, today } from './timetable'

export const todayView = ref<TodayView | null>(null)
export const taskSummaries = ref<TaskSummary[]>([])
export const todoError = ref<string | null>(null)

/** 等着回答「整个写完了吗」的任务；有值时弹 FinishDialog */
export const finishPrompt = ref<{ taskId: number; title: string } | null>(null)

let loading: Promise<void> | null = null

export function reloadTodo(): Promise<void> {
  loading = (async () => {
    try {
      const [view, tasks] = await Promise.all([window.gsd.invoke('todo:today'), window.gsd.invoke('todo:tasks')])
      todayView.value = view
      taskSummaries.value = tasks
      todoError.value = null
    } catch (e) {
      todoError.value = errorText(e)
    }
  })()
  return loading
}

export function ensureTodo(): Promise<void> {
  return loading ?? reloadTodo()
}

// 跨天、课表改了（主进程会重排）：重读
watch([today, timetableVersion], () => {
  if (loading) void reloadTodo()
})
window.setInterval(() => {
  if (loading) void reloadTodo()
}, 60_000)
window.addEventListener('focus', () => {
  if (loading) void reloadTodo()
})
window.gsd.onEvent((e) => {
  if (e.type === 'task_done' && loading) void reloadTodo()
})

/** 跑一个操作，完了重读；出错把原因放进 todoError 并抛给调用方 */
async function act<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    todoError.value = errorText(e)
    throw e
  } finally {
    await reloadTodo()
  }
}

/** 勾掉一段；剩余扣到 0 时弹「整个写完了吗」 */
export async function checkBlock(blockId: number): Promise<void> {
  const r = await act(() => window.gsd.invoke('todo:check', blockId))
  if (r.askFinished) finishPrompt.value = { taskId: r.task.id, title: r.task.title }
}

export const uncheckBlock = (blockId: number) => act(() => window.gsd.invoke('todo:uncheck', blockId))
export const skipBlock = (blockId: number) => act(() => window.gsd.invoke('todo:skip', blockId))
export const finishTask = (taskId: number, answer: FinishAnswer) => act(() => window.gsd.invoke('todo:finish', taskId, answer))
export const acceptReduction = (r: DailyReduction) => act(() => window.gsd.invoke('todo:acceptReduction', r))
/** 存任务；检查不过时抛错，不改 todoError（表单自己显示） */
export async function saveTask(input: TaskInput) {
  try {
    return await window.gsd.invoke('todo:saveTask', input)
  } finally {
    await reloadTodo()
  }
}
export async function deleteTask(id: number) {
  try {
    await window.gsd.invoke('todo:deleteTask', id)
  } finally {
    await reloadTodo()
  }
}
