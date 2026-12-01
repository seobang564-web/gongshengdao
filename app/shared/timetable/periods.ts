/**
 * 节次：由几项设置推出每节课的起止钟点（开题报告 3.5，SPEC-TM-2）。
 *
 * 用户填：一天几节、第 1 节开始、每节几分钟、短休息、长休息、第 5 节开始、第 9 节开始。
 * 午休和晚饭各校差别大，所以第 5、9 节直接填，不推算。其余节次：
 *   1→2、3→4、5→6、7→8、9→10 之间是短休息；2→3、6→7 之间是长休息；
 *   第 10 节以后（有的学校有 11、12 节）每节之间都是短休息。
 *
 * 例（开题 3.5）：08:00 / 45 分钟 / 短休 5 / 长休 25 / 第 5 节 14:00 / 第 9 节 19:00
 *   → 1: 08:00–08:45　2: 08:50–09:35　3: 10:00–10:45 … 10: 19:50–20:35
 *
 * 推出来以后每一行还能手改（作息不完全合规则的学校），存库的是这些行，查时间只看行。
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */

/** 一天最少、最多几节 */
export const MIN_PERIODS = 4
export const MAX_PERIODS = 14

/** 'HH:MM' */
export type Clock = string

export interface PeriodRule {
  /** 一天几节 */
  count: number
  /** 第 1 节开始 */
  firstStart: Clock
  /** 每节课几分钟 */
  length: number
  /** 短休息几分钟 */
  shortBreak: number
  /** 长休息几分钟 */
  longBreak: number
  /** 第 5 节开始（午休后），节数不到 5 时不用 */
  p5Start: Clock
  /** 第 9 节开始（晚饭后），节数不到 9 时不用 */
  p9Start: Clock
}

export interface PeriodTime {
  period: number
  start: Clock
  end: Clock
}

/** 默认值：开题报告 3.5 的例子 */
export const DEFAULT_PERIOD_RULE: PeriodRule = {
  count: 10,
  firstStart: '08:00',
  length: 45,
  shortBreak: 5,
  longBreak: 25,
  p5Start: '14:00',
  p9Start: '19:00',
}

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isClock(s: unknown): s is Clock {
  return typeof s === 'string' && CLOCK.test(s)
}

/** 'HH:MM' → 当天第几分钟 */
export function toMinutes(clock: Clock): number {
  const m = CLOCK.exec(clock)
  if (!m) throw new RangeError(`钟点不合法：${clock}（应为 HH:MM）`)
  return Number(m[1]) * 60 + Number(m[2])
}

/** 当天第几分钟 → 'HH:MM'（超出当天时报错） */
export function toClock(minutes: number): Clock {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) {
    throw new RangeError(`超出了当天：第 ${minutes} 分钟`)
  }
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(minutes / 60))}:${p(minutes % 60)}`
}

/** 第 n 节和上一节之间是什么休息；第 1 节是 null */
export function breakBefore(period: number): 'short' | 'long' | 'fixed' | null {
  if (period <= 1) return null
  if (period === 5 || period === 9) return 'fixed'
  if (period === 3 || period === 7) return 'long'
  return 'short'
}

/** 检查节次设置；没问题返回空数组 */
export function validateRule(rule: PeriodRule): string[] {
  const errors: string[] = []
  if (!Number.isInteger(rule.count) || rule.count < MIN_PERIODS || rule.count > MAX_PERIODS) {
    errors.push(`一天的节数应在 ${MIN_PERIODS}–${MAX_PERIODS} 之间`)
  }
  if (!Number.isInteger(rule.length) || rule.length < 10 || rule.length > 180) {
    errors.push('每节课的时长应在 10–180 分钟之间')
  }
  for (const [name, v] of [
    ['短休息', rule.shortBreak],
    ['长休息', rule.longBreak],
  ] as const) {
    if (!Number.isInteger(v) || v < 0 || v > 120) errors.push(`${name}应在 0–120 分钟之间`)
  }
  if (!isClock(rule.firstStart)) errors.push('第 1 节的开始时间不对')
  if (rule.count >= 5 && !isClock(rule.p5Start)) errors.push('第 5 节的开始时间不对')
  if (rule.count >= 9 && !isClock(rule.p9Start)) errors.push('第 9 节的开始时间不对')
  return errors
}

/** 检查一组节次行：从第 1 节起连续、每节先开始后结束、后一节不早于前一节下课、不跨过午夜 */
export function validatePeriods(rows: PeriodTime[]): string[] {
  const errors: string[] = []
  if (rows.length < MIN_PERIODS || rows.length > MAX_PERIODS) {
    errors.push(`一天的节数应在 ${MIN_PERIODS}–${MAX_PERIODS} 之间`)
  }
  let prevEnd = -1
  rows.forEach((row, i) => {
    const n = i + 1
    if (row.period !== n) {
      errors.push(`节次应从第 1 节起连续，第 ${n} 行写的是第 ${row.period} 节`)
      return
    }
    if (!isClock(row.start) || !isClock(row.end)) {
      errors.push(`第 ${n} 节的时间不对`)
      prevEnd = -1
      return
    }
    const s = toMinutes(row.start)
    const e = toMinutes(row.end)
    if (e <= s) errors.push(`第 ${n} 节的下课时间要晚于上课时间`)
    if (prevEnd >= 0 && s < prevEnd) errors.push(`第 ${n} 节在第 ${n - 1} 节下课之前就开始了`)
    prevEnd = e
  })
  return errors
}

/** 按设置推出各节起止；设置有问题或推到了午夜以后就报错（错误信息是给人看的） */
export function derivePeriods(rule: PeriodRule): PeriodTime[] {
  const ruleErrors = validateRule(rule)
  if (ruleErrors.length) throw new RangeError(ruleErrors.join('；'))
  const rows: PeriodTime[] = []
  let start = toMinutes(rule.firstStart)
  for (let n = 1; n <= rule.count; n++) {
    if (n > 1) {
      const prevEnd = start + rule.length
      const kind = breakBefore(n)
      if (kind === 'fixed') {
        start = toMinutes(n === 5 ? rule.p5Start : rule.p9Start)
        if (start < prevEnd) {
          throw new RangeError(`第 ${n} 节的开始时间（${toClock(start)}）早于第 ${n - 1} 节下课（${clockOrLate(prevEnd)}）`)
        }
      } else {
        start = prevEnd + (kind === 'long' ? rule.longBreak : rule.shortBreak)
      }
    }
    const end = start + rule.length
    if (end >= 24 * 60) throw new RangeError(`第 ${n} 节要到午夜以后才下课，请检查设置`)
    rows.push({ period: n, start: toClock(start), end: toClock(end) })
  }
  return rows
}

function clockOrLate(minutes: number): string {
  return minutes < 24 * 60 ? toClock(minutes) : '午夜以后'
}

/** 第 from–to 节的起止：取第 from 节的开始和第 to 节的结束 */
export function slotTime(rows: PeriodTime[], from: number, to: number): { start: Clock; end: Clock } {
  const a = rows.find((r) => r.period === from)
  const b = rows.find((r) => r.period === to)
  if (!a || !b) throw new RangeError(`节次设置里没有第 ${a ? to : from} 节`)
  return { start: a.start, end: b.end }
}

/** 「1-2节」「第3节」这样的写法，界面用 */
export function periodLabel(from: number, to: number): string {
  return from === to ? `第${from}节` : `${from}-${to}节`
}
