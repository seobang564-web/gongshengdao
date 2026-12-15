/**
 * 一天的日程状态（14 号分支）：由课表、待办、作息推出现在是 起床 / 空闲 / 上课 / 学习 / 睡觉 中的哪一个。
 * 纯函数：「现在」（当地日期 + 当天第几分钟）、今天的课和阶段都由调用方给，函数里没有 Date。
 *
 * 优先级：上课 > 睡觉 > 学习 > 起床 > 空闲
 *   class  现在在某节课的 [开始, 结束) 里；相邻两节课中间隔 ≤ 20 分钟就合并（课间不来回飞）。
 *          上课排在睡觉前面：睡觉时段里有课（早八、晚课）也去上课。
 *   sleep  作息「几点以后不再安排」到第二天「几点开始安排」（7 号定的睡觉时段）
 *   study  作业 / 每日必做的某一段正在进行（没勾；勾了就不算）；相邻两段隔 ≤ 15 分钟合并。可调整活动（跑步、社团）不算学习
 *   wake   「几点开始安排」以后 20 分钟
 *   idle   其余
 * since / until 是相对今天 0 点的分钟数（可以 < 0：昨晚开始睡；可以 ≥ 1440：睡到明早），调用方换成毫秒时间戳发事件。
 */
import type { ScheduleState } from '../events'
import type { BlockStatus, Now, TaskKind } from '../schedule/types'

export const CLASS_MERGE_MIN = 20
export const STUDY_MERGE_MIN = 15
export const WAKE_MIN = 20
const DAY = 1440

/** 状态为什么是这样（调试面板、日志用的代号，不带课名、任务名） */
export type DayWhy = 'course' | 'block' | 'night' | 'morning' | 'free' | 'forced'

export interface DayFlowInput {
  now: Now
  /** 作息「几点开始安排」「几点以后不再安排」（当天第几分钟，dayEnd 可以是 1440） */
  dayStart: number
  dayEnd: number
  /** 今天实际要上的课（getDay 的 courses，已叠加调课） */
  courses: { startMin: number; endMin: number }[]
  /** 今天的阶段（todo.today() 的 blocks） */
  blocks: { startMin: number; endMin: number; status: BlockStatus; kind: TaskKind }[]
}

export interface DayStateInfo {
  state: ScheduleState
  /** 相对今天 0 点的分钟数 */
  since: number
  until: number | null
  why: DayWhy
}

/** 区间按开始排好，间隔 ≤ gap 的合并 */
export function mergeIntervals(list: { startMin: number; endMin: number }[], gap: number): [number, number][] {
  const sorted = list.filter((x) => x.endMin > x.startMin).map((x) => [x.startMin, x.endMin] as [number, number]).sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const [s, e] of sorted) {
    const last = out.at(-1)
    if (last && s - last[1] <= gap) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

const inAny = (list: [number, number][], m: number) => list.some(([s, e]) => m >= s && m < e)

interface Prepared {
  classes: [number, number][]
  study: [number, number][]
  dayStart: number
  dayEnd: number
}

function prepare(input: DayFlowInput): Prepared {
  const studyBlocks = input.blocks.filter((b) => b.status !== 'done' && (b.kind === 'homework' || b.kind === 'daily'))
  return {
    classes: mergeIntervals(input.courses, CLASS_MERGE_MIN),
    study: mergeIntervals(studyBlocks, STUDY_MERGE_MIN),
    dayStart: input.dayStart,
    dayEnd: input.dayEnd,
  }
}

/** 今天第 m 分钟（0–1439）是什么状态 */
function stateAtMin(p: Prepared, m: number): { state: ScheduleState; why: DayWhy } {
  if (inAny(p.classes, m)) return { state: 'class', why: 'course' }
  if (m >= p.dayEnd || m < p.dayStart) return { state: 'sleep', why: 'night' }
  if (inAny(p.study, m)) return { state: 'study', why: 'block' }
  if (m < p.dayStart + WAKE_MIN) return { state: 'wake', why: 'morning' }
  return { state: 'idle', why: 'free' }
}

export function dayStateAt(input: DayFlowInput): DayStateInfo {
  const p = prepare(input)
  const m = Math.max(0, Math.min(DAY - 1, Math.floor(input.now.minute)))
  const cur = stateAtMin(p, m)
  let since = m
  while (since > 0 && stateAtMin(p, since - 1).state === cur.state) since--
  // 从 0 点就在睡：从昨晚「不再安排」开始（按今天的作息算）
  if (since === 0 && cur.state === 'sleep' && p.dayEnd < DAY) since = p.dayEnd - DAY
  let until: number | null = m + 1
  while (until < DAY && stateAtMin(p, until).state === cur.state) until++
  if (until >= DAY) until = cur.state === 'sleep' ? DAY + p.dayStart : DAY
  return { state: cur.state, since, until, why: cur.why }
}

/** 一整天按分钟走一遍：每次状态变化一行（证据、调试） */
export function dayTimeline(input: Omit<DayFlowInput, 'now'> & { date: string }): { from: number; to: number; state: ScheduleState; why: DayWhy }[] {
  const p = prepare({ ...input, now: { date: input.date, minute: 0 } })
  const out: { from: number; to: number; state: ScheduleState; why: DayWhy }[] = []
  for (let m = 0; m < DAY; m++) {
    const s = stateAtMin(p, m)
    const last = out.at(-1)
    if (last && last.state === s.state) last.to = m + 1
    else out.push({ from: m, to: m + 1, state: s.state, why: s.why })
  }
  return out
}

/** 相对某天 0 点的分钟 → 毫秒时间戳（当地时间；跨天按日历算，夏令时也对） */
export function minuteToMs(date: string, minute: number): number {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number]
  const dayOffset = Math.floor(minute / DAY)
  const mm = minute - dayOffset * DAY
  return new Date(y, mo - 1, d + dayOffset, Math.floor(mm / 60), mm % 60, 0, 0).getTime()
}

export const DAY_STATE_TEXT: Record<ScheduleState, string> = { wake: '起床', idle: '空闲', class: '上课', study: '学习', sleep: '睡觉' }

/** 主进程推给桌面页、调试面板看的日程状态（since / until 是毫秒时间戳） */
export interface DayFlowView {
  state: ScheduleState
  since: number
  until: number | null
  why: DayWhy
  /** 调试面板强制的状态（null = 跟日程） */
  forced: ScheduleState | null
}
