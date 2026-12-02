/**
 * 页面这一头的提醒状态（7 号分支）：提醒条（今日待办页、首页）和左边栏的未读数共用一份。
 * 数据在主进程（reminder 表）；收到 reminder / deadline_risk / task_done 事件、待办变了、每分钟、窗口拿回焦点时重读——
 * 上课、阶段开始的提醒过了开始时间会自己消失，问进度的那段勾了也会消失，都是主进程按现在的状态筛的。
 */
import { ref, watch } from 'vue'
import type { ReminderItem, SnoozeUntil } from '@shared/reminders'
import { errorText } from './timetable'
import { reloadTodo, todayView } from './todo'

export const reminders = ref<ReminderItem[]>([])
export const reminderError = ref<string | null>(null)

let started = false

export async function reloadReminders(): Promise<void> {
  started = true
  try {
    reminders.value = await window.gsd.invoke('reminders:list')
    reminderError.value = null
  } catch (e) {
    reminderError.value = errorText(e)
  }
}

window.gsd.onEvent((e) => {
  if (e.type === 'reminder' || e.type === 'deadline_risk' || e.type === 'task_done') void reloadReminders()
})
// 待办重读了（勾选、没做、重排……）：问进度、截止风险可能已经不算数了
watch(todayView, () => {
  if (started) void reloadReminders()
})
window.setInterval(() => {
  if (started) void reloadReminders()
}, 60_000)
window.addEventListener('focus', () => {
  if (started) void reloadReminders()
})

async function act(fn: () => Promise<unknown>, alsoTodo = false): Promise<void> {
  try {
    await fn()
    reminderError.value = null
  } catch (e) {
    reminderError.value = errorText(e)
  } finally {
    if (alsoTodo) await reloadTodo()
    await reloadReminders()
  }
}

/** 知道了：只表示收到，截止风险到间隔还会再提醒 */
export const ackReminder = (id: number) => act(() => window.gsd.invoke('reminders:ack', id))
export const snoozeRisk = (taskId: number, until: SnoozeUntil) => act(() => window.gsd.invoke('reminders:snooze', taskId, until))

/** 「几点」：今天的只写钟点，别的天带上日期 */
export function clockText(ms: number): string {
  const d = new Date(ms)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const t = new Date()
  if (d.toDateString() === t.toDateString()) return hm
  const tomorrow = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)
  if (d.toDateString() === tomorrow.toDateString()) return `明天 ${hm}`
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`
}
