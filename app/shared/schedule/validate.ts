/**
 * 任务、作息、排程设置的录入检查。5 号分支的表单和主进程用同一套（主进程不信任页面传来的数据）。
 * 返回错误列表，空数组就是没问题；每条是给人看的中文。
 */
import { isClock, isDateStr, type Clock, type DateStr } from '../timetable'
import { TASK_KINDS } from '../events'
import { clockMin, isScheduleClock } from './free'
import { PREFERRED_PERIODS, TASK_STATUSES, type Preferred, type ScheduleConfig, type TaskKind, type TaskStatus } from './types'

/** 新建 / 修改一个任务。带 id 是改原来那条 */
export interface TaskInput {
  id?: number
  title: string
  kind: TaskKind
  /** 作业必填；其他两类不填 */
  deadline?: { date: DateStr; time: Clock } | null
  estimateMin: number
  /** 不填：新建时等于预计耗时，修改时保持原样 */
  remainingMin?: number
  /** 不填：作业和可调整活动可分段，每日必做不分段 */
  splittable?: boolean
  /** 不填用设置里的默认值 */
  minSeg?: number
  maxSeg?: number
  preferred?: Preferred | null
  weekdays?: number
  status?: TaskStatus
}

/** 新建 / 修改一个作息固定项 */
export interface RoutineInput {
  id?: number
  name: string
  start: Clock
  end: Clock
  weekdays?: number
  bufferAfter?: number | null
}

const MAX_MIN = 6000
const isInt = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi

export function validateTaskInput(t: TaskInput): string[] {
  const e: string[] = []
  if (!t || typeof t !== 'object') return ['任务是空的']
  if (typeof t.title !== 'string' || t.title.trim() === '') e.push('任务名称不能为空')
  if (!(TASK_KINDS as readonly string[]).includes(t.kind)) e.push('任务类别只能是课程作业、每日必做、可调整活动')
  if (t.kind === 'homework') {
    if (!t.deadline || !isDateStr(t.deadline.date) || !isClock(t.deadline.time)) e.push('课程作业要填截止日期和钟点')
  } else if (t.deadline) {
    e.push('只有课程作业有截止时间')
  }
  if (!isInt(t.estimateMin, 1, MAX_MIN)) e.push(`预计耗时要是 1–${MAX_MIN} 之间的整数分钟`)
  if (t.remainingMin !== undefined && !isInt(t.remainingMin, 0, MAX_MIN)) e.push(`剩余耗时要是 0–${MAX_MIN} 之间的整数分钟`)
  if (t.minSeg !== undefined && !isInt(t.minSeg, 5, 600)) e.push('单段最短要是 5–600 分钟')
  if (t.maxSeg !== undefined && !isInt(t.maxSeg, 5, 600)) e.push('单段最长要是 5–600 分钟')
  if (isInt(t.minSeg, 5, 600) && isInt(t.maxSeg, 5, 600) && t.maxSeg < t.minSeg) e.push('单段最长不能比最短还短')
  if (t.preferred != null && !(PREFERRED_PERIODS as readonly string[]).includes(t.preferred)) e.push('偏好时段只能是上午、下午、晚上')
  if (t.weekdays !== undefined && !isInt(t.weekdays, 1, 127)) e.push('一周里至少选一天')
  if (t.status !== undefined && !(TASK_STATUSES as readonly string[]).includes(t.status)) e.push('任务状态不对')
  return e
}

export function validateRoutineInput(r: RoutineInput): string[] {
  const e: string[] = []
  if (!r || typeof r !== 'object') return ['作息项是空的']
  if (typeof r.name !== 'string' || r.name.trim() === '') e.push('作息项名称不能为空')
  if (!isClock(r.start) || !isClock(r.end)) e.push('开始、结束要写成 HH:MM')
  else if (r.end <= r.start) e.push('结束要晚于开始（不能跨过午夜）')
  if (r.weekdays !== undefined && !isInt(r.weekdays, 1, 127)) e.push('一周里至少选一天')
  if (r.bufferAfter != null && !isInt(r.bufferAfter, 0, 120)) e.push('结束后的缓冲要是 0–120 分钟')
  return e
}

export function validateScheduleConfig(c: ScheduleConfig): string[] {
  const e: string[] = []
  if (!c || typeof c !== 'object') return ['排程设置是空的']
  if (!isScheduleClock(c.dayStart) || !isScheduleClock(c.dayEnd)) e.push('起止时刻要写成 HH:MM（结束可以写 24:00）')
  else if (clockMin(c.dayEnd) <= clockMin(c.dayStart)) e.push('不再安排的时刻要晚于开始安排的时刻')
  const mins: [keyof ScheduleConfig, string, number, number][] = [
    ['beforeClass', '上课前路程', 0, 120],
    ['afterClassTravel', '下课后路程', 0, 120],
    ['afterClassRest', '下课后休息', 0, 120],
    ['afterOther', '其他占用后的缓冲', 0, 120],
    ['minFreeSlot', '最短可用空闲', 5, 120],
    ['shortSlot', '短空闲段阈值', 5, 240],
    ['gapSameTask', '同一任务两段的间隔', 0, 240],
    ['defaultMinSeg', '默认单段最短', 5, 600],
    ['defaultMaxSeg', '默认单段最长', 5, 600],
    ['horizonDays', '往后排的天数', 1, 60],
  ]
  for (const [k, name, lo, hi] of mins) if (!isInt(c[k], lo, hi)) e.push(`${name}要是 ${lo}–${hi} 之间的整数`)
  if (isInt(c.defaultMinSeg, 5, 600) && isInt(c.defaultMaxSeg, 5, 600) && c.defaultMaxSeg < c.defaultMinSeg) {
    e.push('默认单段最长不能比最短还短')
  }
  if (typeof c.ampleRatio !== 'number' || !(c.ampleRatio >= 1 && c.ampleRatio <= 10)) e.push('充裕倍数要在 1–10 之间')
  return e
}
