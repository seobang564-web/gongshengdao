/**
 * 教学周（SPEC-TM-1）：只回答「今天是第几周星期几」就能推出全学期教学周。
 * 20 个随机日期对照人工推算的答案，同时和另一种算法（从第 1 周周一一天一天往后数）交叉核对。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  addDays,
  dateOfWeek,
  dayNumber,
  isDateStr,
  teachingWeek,
  todayOf,
  week1MondayFrom,
  weekdayOf,
} from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'

interface DateCase {
  week1Monday: string
  date: string
  weekday: number
  week: number
  parity: 'odd' | 'even'
  note?: string
}
const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures/timetable/teaching_weeks.json'), 'utf8'),
) as {
  anchors: { anchor: string; anchorWeek: number; week1Monday: string; note: string }[]
  random: DateCase[]
  boundary: DateCase[]
}

/** 另一种算法：从第 1 周周一起一天一天地走，每过一个星期一周数加一（往前走就减一） */
function walk(week1Monday: string, date: string): number {
  let week = 1
  let d = week1Monday
  const target = dayNumber(date)
  if (target >= dayNumber(d)) {
    while (dayNumber(d) < target) {
      d = addDays(d, 1)
      if (weekdayOf(d) === 1) week++
    }
  } else {
    while (dayNumber(d) > target) {
      if (weekdayOf(d) === 1) week--
      d = addDays(d, -1)
    }
  }
  return week
}

const report: Record<string, unknown[]> = { anchors: [], random: [], boundary: [] }

describe('倒推第 1 周周一', () => {
  it.each(fixture.anchors)('$anchor 是第 $anchorWeek 周 → $week1Monday（$note）', (a) => {
    const got = week1MondayFrom(a.anchor, a.anchorWeek)
    report.anchors.push({ ...a, actual: got, pass: got === a.week1Monday })
    expect(got).toBe(a.week1Monday)
    expect(weekdayOf(got)).toBe(1)
  })

  it('开题 3.5 的例子：2026-10-22 第 8 周周四 → 2026-08-31', () => {
    expect(week1MondayFrom('2026-10-22', 8, 4)).toBe('2026-08-31')
  })

  it('不合法的输入报错', () => {
    expect(() => week1MondayFrom('2026-10-22', 0)).toThrow()
    expect(() => week1MondayFrom('2026-10-22', 21)).toThrow()
    expect(() => week1MondayFrom('2026-10-22', 8, 8)).toThrow()
    expect(() => week1MondayFrom('2026-02-30', 8)).toThrow()
    expect(() => week1MondayFrom('2026/10/22', 8)).toThrow()
  })
})

describe('随机 20 个日期（SPEC-TM-1）', () => {
  it('正好 20 个', () => expect(fixture.random).toHaveLength(20))

  it.each(fixture.random)('$date → 第 $week 周 $parity', (c) => {
    const got = teachingWeek(c.date, c.week1Monday)
    const walked = walk(c.week1Monday, c.date)
    const pass = got.week === c.week && got.parity === c.parity && got.weekday === c.weekday && walked === c.week
    report.random.push({ ...c, actual: { week: got.week, parity: got.parity, weekday: got.weekday }, walked, pass })
    expect(got.week).toBe(c.week)
    expect(got.parity).toBe(c.parity)
    expect(got.weekday).toBe(c.weekday)
    expect(walked).toBe(c.week)
  })
})

describe('边界日期', () => {
  it.each(fixture.boundary)('$date（$note）→ 第 $week 周', (c) => {
    const got = teachingWeek(c.date, c.week1Monday)
    const pass = got.week === c.week && got.parity === c.parity && got.weekday === c.weekday
    report.boundary.push({ ...c, actual: { week: got.week, parity: got.parity, weekday: got.weekday }, pass })
    expect(got).toMatchObject({ week: c.week, parity: c.parity, weekday: c.weekday })
    expect(walk(c.week1Monday, c.date)).toBe(c.week)
  })

  it('学期内外', () => {
    expect(teachingWeek('2026-08-30', '2026-08-31').inTerm).toBe(false)
    expect(teachingWeek('2026-08-31', '2026-08-31').inTerm).toBe(true)
    expect(teachingWeek('2027-01-17', '2026-08-31').inTerm).toBe(true)
    expect(teachingWeek('2027-01-18', '2026-08-31').inTerm).toBe(false)
  })

  it('第 1 周周一必须是星期一', () => {
    expect(() => teachingWeek('2026-10-22', '2026-09-01')).toThrow()
  })
})

describe('日期工具', () => {
  it('星期几：1 = 星期一 … 7 = 星期日', () => {
    expect(weekdayOf('1970-01-01')).toBe(4)
    expect(weekdayOf('2026-10-22')).toBe(4)
    expect(weekdayOf('2026-12-06')).toBe(7)
    expect(weekdayOf('2026-12-07')).toBe(1)
  })

  it('真实存在的日期才算', () => {
    expect(isDateStr('2028-02-29')).toBe(true)
    expect(isDateStr('2027-02-29')).toBe(false)
    expect(isDateStr('2026-13-01')).toBe(false)
    expect(isDateStr('2026-1-1')).toBe(false)
    expect(isDateStr(20261022)).toBe(false)
  })

  it('加减天数跨月、跨年、跨闰日', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
  })

  it('第几周星期几 → 日期，与 teachingWeek 互逆', () => {
    for (let week = 1; week <= 20; week++) {
      for (let wd = 1; wd <= 7; wd++) {
        const d = dateOfWeek('2026-08-31', week, wd)
        expect(teachingWeek(d, '2026-08-31')).toMatchObject({ week, weekday: wd })
      }
    }
  })

  it('今天按本地时间取', () => {
    expect(todayOf(new Date(2026, 11, 1, 23, 59))).toBe('2026-12-01')
    expect(todayOf(new Date(2026, 0, 9, 0, 0))).toBe('2026-01-09')
  })
})

afterAll(() => {
  const all = [...report.anchors, ...report.random, ...report.boundary] as { pass: boolean }[]
  writeEvidence('teaching_weeks.json', {
    spec: 'SPEC-TM-1',
    method: '20 个随机日期对照人工推算；同时与「从第 1 周周一逐天往后数」的另一种算法交叉核对',
    total: all.length,
    passed: all.filter((r) => r.pass).length,
    ...report,
  })
})
