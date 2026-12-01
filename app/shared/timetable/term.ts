/**
 * 教学周：由「今天是第几周星期几」倒推第 1 周周一，再推任意一天是第几周、单周还是双周（开题报告 3.5，SPEC-TM-1）。
 *
 *   第 1 周周一 = 今天 − ((第几周 − 1) × 7 + (星期几 − 1)) 天
 *   日期 D 的教学周 = ⌊(D − 第 1 周周一) ÷ 7⌋ + 1
 *
 * 例：2026-10-22（周四）是第 8 周周四 → 第 1 周周一 = 2026-08-31。
 *
 * 日期一律是当地日历上的「YYYY-MM-DD」，不是时刻。天数差按 UTC 的日序号算（Date.UTC），
 * 和电脑在哪个时区、有没有夏令时都无关。「今天」由调用方用本地时间取（todayOf），逻辑里不直接 new Date()。
 *
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */
import { TERM_WEEKS } from './weeks'

/** 当地日历上的一天：'YYYY-MM-DD' */
export type DateStr = string

const DAY_MS = 86_400_000
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

export const WEEKDAY_NAMES = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'] as const
export const WEEKDAY_SHORT = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

/** 是不是一个真实存在的日期（2026-02-30 不算） */
export function isDateStr(s: unknown): s is DateStr {
  if (typeof s !== 'string') return false
  const m = DATE_PATTERN.exec(s)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1970 || y > 2999 || mo < 1 || mo > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

function assertDate(s: unknown, what = '日期'): asserts s is DateStr {
  if (!isDateStr(s)) throw new RangeError(`${what}不合法：${String(s)}（应为 YYYY-MM-DD）`)
}

/** 日序号：1970-01-01 是 0 */
export function dayNumber(date: DateStr): number {
  assertDate(date)
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / DAY_MS
}

export function fromDayNumber(n: number): DateStr {
  return new Date(n * DAY_MS).toISOString().slice(0, 10)
}

export function addDays(date: DateStr, days: number): DateStr {
  return fromDayNumber(dayNumber(date) + days)
}

/** 星期几：1 = 星期一 … 7 = 星期日（1970-01-01 是星期四） */
export function weekdayOf(date: DateStr): number {
  return ((((dayNumber(date) + 3) % 7) + 7) % 7) + 1
}

/** 某个时刻在本地时区是哪一天 */
export function todayOf(now: Date): DateStr {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

/**
 * 「date 那天是第 week 周星期 weekday」→ 第 1 周周一。
 * 正常用法里 weekday 就是 date 自己的星期几（weekdayOf(date)），不传时也按这个算。
 */
export function week1MondayFrom(date: DateStr, week: number, weekday = weekdayOf(date)): DateStr {
  assertDate(date)
  if (!Number.isInteger(week) || week < 1 || week > TERM_WEEKS) {
    throw new RangeError(`第几周应在 1–${TERM_WEEKS} 之间：${week}`)
  }
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
    throw new RangeError(`星期几应在 1–7 之间：${weekday}`)
  }
  return addDays(date, -((week - 1) * 7 + (weekday - 1)))
}

export interface TeachingWeek {
  /** 第几周；学期开始前是 0 或负数，过了第 20 周大于 20 */
  week: number
  /** 单周 / 双周（week ≤ 0 时也照奇偶算，但没有意义） */
  parity: 'odd' | 'even'
  /** 在不在 1–20 周里 */
  inTerm: boolean
  /** 星期几：1 = 星期一 … 7 = 星期日 */
  weekday: number
}

/** 日期 → 第几周、单双周 */
export function teachingWeek(date: DateStr, week1Monday: DateStr): TeachingWeek {
  assertDate(week1Monday, '第 1 周周一')
  if (weekdayOf(week1Monday) !== 1) throw new RangeError(`第 1 周周一不是星期一：${week1Monday}`)
  const week = Math.floor((dayNumber(date) - dayNumber(week1Monday)) / 7) + 1
  return {
    week,
    parity: Math.abs(week) % 2 === 1 ? 'odd' : 'even',
    inTerm: week >= 1 && week <= TERM_WEEKS,
    weekday: weekdayOf(date),
  }
}

/** 第 week 周的星期 weekday 是哪一天 */
export function dateOfWeek(week1Monday: DateStr, week: number, weekday: number): DateStr {
  return addDays(week1Monday, (week - 1) * 7 + (weekday - 1))
}

/** 「12月1日」这样的短写法，界面用 */
export function shortDate(date: DateStr): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}月${d}日`
}
