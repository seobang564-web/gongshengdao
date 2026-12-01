/**
 * 页面这一头的课表状态：课表页、今日课程卡、首页、学期设置页共用一份。
 * 数据在主进程（数据库），这里只缓存一份；改了课、改了学期 / 节次以后调 reloadTimetable()，大家一起更新。
 */
import { computed, ref } from 'vue'
import { teachingWeek, todayOf, type DateStr, type TimetableData, type TimetableSource } from '@shared/timetable'

export const timetable = ref<TimetableData | null>(null)
export const timetableError = ref<string | null>(null)
/** 每次重新读课表加一：今日课程卡这类自己去查某一天的组件，看它变了就重查 */
export const timetableVersion = ref(0)

let loading: Promise<void> | null = null

/** 叠加调课要的输入（课表 + 全部调课记录）：周视图、调课页用它在页面里直接算，和主进程同一套 coursesOnDate */
export const timetableSource = computed<TimetableSource | null>(() => {
  const t = timetable.value
  return t ? { week1Monday: t.week1Monday, courses: t.courses, periods: t.periods, overrides: t.overrides } : null
})

export function reloadTimetable(): Promise<void> {
  loading = (async () => {
    try {
      timetable.value = await window.gsd.invoke('timetable:get')
      timetableError.value = null
      timetableVersion.value++
    } catch (e) {
      timetableError.value = errorText(e)
    }
  })()
  return loading
}

/** 还没读过就读一次；读过了直接用 */
export function ensureTimetable(): Promise<void> {
  return loading ?? reloadTimetable()
}

// —— 现在几点：每 20 秒看一次，课卡上「正在上 / 已下课」和跨天都靠它 ——
export const now = ref(new Date())
window.setInterval(() => (now.value = new Date()), 20_000)
export const today = computed<DateStr>(() => todayOf(now.value))
export const nowMinutes = computed(() => now.value.getHours() * 60 + now.value.getMinutes())

/** 今天是第几周；没设学期是 null */
export const currentWeek = computed(() => {
  const monday = timetable.value?.week1Monday
  return monday ? teachingWeek(today.value, monday) : null
})

/** 一节课相对现在：已下课 / 正在上 / 还没上 */
export function lessonState(startMin: number, endMin: number, at = nowMinutes.value): 'done' | 'now' | 'next' {
  if (at >= endMin) return 'done'
  if (at >= startMin) return 'now'
  return 'next'
}

/**
 * 主进程抛出来的错误，经过 IPC 以后前面会多一截「Error invoking remote method 'xxx': TimetableInputError: 」，
 * 去掉它，只留给人看的那句话。
 */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  return raw.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^\w*Error:\s*/, '')
}

/** 课程的颜色：按 id 在 6 种里轮换（styles.css 的 --course-1 … --course-6） */
export function courseTone(courseId: number): number {
  return ((courseId - 1) % 6) + 1
}
