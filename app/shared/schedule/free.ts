/**
 * 空闲时段（开题报告 4.3，SPEC-SC-1）：空闲 = 作息窗口 − 课程 − 作息固定项 − 缓冲。
 *
 *   课程       前面留 beforeClass（路程），后面留 afterClassTravel（路程）+ afterClassRest（休息）
 *   作息固定项 按 weekdays 过滤；后面留 bufferAfter，没设就是 afterOther
 *   临时活动   后面留 afterOther（6 号分支传进来）
 * 合并以后取窗口里的补集；短于 minFreeSlot 的空闲段丢掉（太短不用）。
 * 今天只算当前时刻之后：调用方传 fromMin（当前时刻向上取整到 5 分钟）。
 */
import { weekdayOf, type Clock, type DateStr } from '../timetable'
import { clip, subtract } from './interval'
import type { DayCourses, RoutineItem, ScheduleConfig, Span } from './types'

const CLOCK_24 = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/

export function isScheduleClock(s: unknown): s is Clock {
  return typeof s === 'string' && CLOCK_24.test(s)
}

/** 'HH:MM' → 当天第几分钟；允许 '24:00'（= 1440，一天结束） */
export function clockMin(clock: Clock): number {
  if (!isScheduleClock(clock)) throw new RangeError(`钟点不合法：${clock}（应为 HH:MM）`)
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

/** 当天第几分钟 → 'HH:MM'（1440 写成 '24:00'） */
export function minClock(min: number): Clock {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(min / 60))}:${p(min % 60)}`
}

/** 'HH:MM–HH:MM' */
export function spanText([a, b]: Span): string {
  return `${minClock(a)}–${minClock(b)}`
}

/** 这个作息项 / 每日必做在 date 那天有没有（位 0 = 星期一） */
export function onWeekday(weekdays: number, date: DateStr): boolean {
  return (weekdays & (1 << (weekdayOf(date) - 1))) !== 0
}

export type BusyKind = 'course' | 'routine' | 'extra' | 'buffer'

/** 一段占用，带原因（SPEC-SC-1 的证据里逐段列出来） */
export interface BusyPiece {
  startMin: number
  endMin: number
  kind: BusyKind
  label: string
}

/** 作息窗口 [起, 止) */
export function dayWindow(config: ScheduleConfig): Span {
  return [clockMin(config.dayStart), clockMin(config.dayEnd)]
}

/** 这天的全部占用（课程、作息、临时活动和它们的缓冲），没裁到窗口里 */
export function dayBusy(day: DayCourses, routine: readonly RoutineItem[], config: ScheduleConfig): BusyPiece[] {
  const out: BusyPiece[] = []
  const push = (startMin: number, endMin: number, kind: BusyKind, label: string) => {
    const s = Math.max(0, startMin)
    const e = Math.min(1440, endMin)
    if (e > s) out.push({ startMin: s, endMin: e, kind, label })
  }
  for (const c of day.courses) {
    push(c.startMin, c.endMin, 'course', c.name)
    push(c.startMin - config.beforeClass, c.startMin, 'buffer', `${c.name} 课前路程`)
    push(c.endMin, c.endMin + config.afterClassTravel, 'buffer', `${c.name} 课后路程`)
    push(c.endMin + config.afterClassTravel, c.endMin + config.afterClassTravel + config.afterClassRest, 'buffer', `${c.name} 课后休息`)
  }
  for (const r of routine) {
    if (!onWeekday(r.weekdays, day.date)) continue
    const s = clockMin(r.start)
    const e = clockMin(r.end)
    push(s, e, 'routine', r.name)
    push(e, e + (r.bufferAfter ?? config.afterOther), 'buffer', `${r.name}后缓冲`)
  }
  for (const x of day.extra ?? []) {
    push(x.startMin, x.endMin, 'extra', x.name)
    push(x.endMin, x.endMin + config.afterOther, 'buffer', `${x.name}后缓冲`)
  }
  return out.sort(
    (a, b) => a.startMin - b.startMin || a.endMin - b.endMin || a.kind.localeCompare(b.kind) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
  )
}

/**
 * 这天的空闲段。
 * fromMin：从几点起算（今天传当前时刻向上取整到 5 分钟，以后的日子传 0）
 * minus：另外要扣掉的时间（保留的排程块）
 * 扣完、裁完以后，短于 minFreeSlot 的段丢掉。
 */
export function freeSlots(
  day: DayCourses,
  routine: readonly RoutineItem[],
  config: ScheduleConfig,
  fromMin = 0,
  minus: readonly Span[] = [],
): Span[] {
  const [ws, we] = dayWindow(config)
  const busy = dayBusy(day, routine, config).map((p): Span => [p.startMin, p.endMin])
  const open = clip(subtract([[ws, we]], [...busy, ...minus]), fromMin, 1440)
  return open.filter(([a, b]) => b - a >= config.minFreeSlot)
}

/** 时间线上的一段：给人看的计算过程（SPEC-SC-1 的证据） */
export interface TimelineRow {
  start: Clock
  end: Clock
  /** busy 占用（课程、作息、临时活动）；buffer 只有缓冲；free 空闲；short 空着但太短不用 */
  status: 'busy' | 'buffer' | 'free' | 'short'
  minutes: number
  /** 占用原因 */
  reasons: string[]
}

/** 把窗口里的这一天切成一段一段，标上为什么占用或空闲 */
export function dayTimeline(day: DayCourses, routine: readonly RoutineItem[], config: ScheduleConfig): TimelineRow[] {
  const [ws, we] = dayWindow(config)
  const pieces = dayBusy(day, routine, config)
  const free = freeSlots(day, routine, config)
  const cuts = new Set<number>([ws, we])
  for (const p of pieces) cuts.add(Math.min(we, Math.max(ws, p.startMin))).add(Math.min(we, Math.max(ws, p.endMin)))
  for (const [a, b] of free) cuts.add(a).add(b)
  const points = [...cuts].sort((a, b) => a - b)

  const rows: TimelineRow[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]]
    const cover = pieces.filter((p) => p.startMin < b && p.endMin > a)
    const primary = cover.filter((p) => p.kind !== 'buffer').map((p) => p.label)
    const buffers = cover.filter((p) => p.kind === 'buffer').map((p) => p.label)
    let status: TimelineRow['status']
    let reasons: string[]
    if (primary.length) [status, reasons] = ['busy', primary]
    else if (buffers.length) [status, reasons] = ['buffer', buffers]
    else [status, reasons] = [free.some(([s, e]) => s <= a && b <= e) ? 'free' : 'short', []]
    const last = rows[rows.length - 1]
    // 相邻的缓冲段合成一段（原因并起来），其他的同因才合
    if (last && last.status === status && (status === 'buffer' || last.reasons.join('、') === reasons.join('、'))) {
      last.end = minClock(b)
      last.minutes += b - a
      for (const r of reasons) if (!last.reasons.includes(r)) last.reasons.push(r)
    } else {
      rows.push({ start: minClock(a), end: minClock(b), status, minutes: b - a, reasons })
    }
  }
  return rows
}

/** 当前时刻向上取整到 5 分钟（今天从这里开始排） */
export function ceil5(min: number): number {
  return Math.ceil(min / 5) * 5
}
