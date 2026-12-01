/** 节次换算（SPEC-TM-2）：开题 3.5 示例 + 用户学校（11 节）+ 一组 12 节的作息，逐行对照作息表。 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_PERIOD_RULE,
  breakBefore,
  derivePeriods,
  periodLabel,
  slotTime,
  toClock,
  toMinutes,
  validatePeriods,
  validateRule,
  type PeriodRule,
} from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'

const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures/timetable/period_schedules.json'), 'utf8'),
) as { schedules: { name: string; rule: PeriodRule; expected: [string, string][] }[] }

const report: unknown[] = []

describe('三组作息', () => {
  it.each(fixture.schedules)('$name', (s) => {
    const rows = derivePeriods(s.rule)
    const actual = rows.map((r) => [r.start, r.end])
    report.push({ name: s.name, rule: s.rule, expected: s.expected, actual, pass: JSON.stringify(actual) === JSON.stringify(s.expected) })
    expect(rows.map((r) => r.period)).toEqual(s.expected.map((_, i) => i + 1))
    expect(actual).toEqual(s.expected)
    expect(validatePeriods(rows)).toEqual([])
  })

  it('默认值就是开题 3.5 的例子', () => {
    expect(DEFAULT_PERIOD_RULE).toEqual(fixture.schedules[0].rule)
  })

  it('「1-2节」取第 1 节开始、第 2 节结束：08:00–09:35', () => {
    const rows = derivePeriods(DEFAULT_PERIOD_RULE)
    expect(slotTime(rows, 1, 2)).toEqual({ start: '08:00', end: '09:35' })
    expect(slotTime(rows, 3, 4)).toEqual({ start: '10:00', end: '11:35' })
    expect(slotTime(rows, 5, 6)).toEqual({ start: '14:00', end: '15:35' })
    expect(() => slotTime(rows, 9, 11)).toThrow()
  })
})

describe('休息的规律', () => {
  it('1→2、3→4… 短休，2→3、6→7 长休，5、9 单独填，10 以后都是短休', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(breakBefore)).toEqual([
      null, 'short', 'long', 'short', 'fixed', 'short', 'long', 'short', 'fixed', 'short', 'short', 'short',
    ])
  })

  it('节数少于 9 时不用第 9 节的时间', () => {
    const rows = derivePeriods({ ...DEFAULT_PERIOD_RULE, count: 8, p9Start: '' })
    expect(rows).toHaveLength(8)
    expect(rows[7]).toEqual({ period: 8, start: '16:50', end: '17:35' })
  })
})

describe('设置有问题时报错', () => {
  it.each([
    ['第 5 节早于第 4 节下课', { p5Start: '11:00' }],
    ['第 9 节早于第 8 节下课', { p9Start: '17:00' }],
    ['推到午夜以后', { count: 14, p9Start: '22:00' }],
    ['节数太多', { count: 15 }],
    ['节数太少', { count: 3 }],
    ['课时为 0', { length: 0 }],
    ['休息为负', { shortBreak: -5 }],
    ['钟点写错', { firstStart: '8:00' }],
  ])('%s', (_name, patch) => {
    expect(() => derivePeriods({ ...DEFAULT_PERIOD_RULE, ...patch } as PeriodRule)).toThrow()
  })

  it('validateRule 把问题列出来', () => {
    expect(validateRule(DEFAULT_PERIOD_RULE)).toEqual([])
    expect(validateRule({ ...DEFAULT_PERIOD_RULE, length: 0, firstStart: 'x' })).toHaveLength(2)
  })

  it('手改的节次：重叠、倒着、不连续都查得出来', () => {
    const rows = derivePeriods(DEFAULT_PERIOD_RULE)
    expect(validatePeriods(rows.map((r, i) => (i === 2 ? { ...r, start: '09:30' } : r)))).not.toEqual([])
    expect(validatePeriods(rows.map((r, i) => (i === 0 ? { ...r, end: '07:00' } : r)))).not.toEqual([])
    expect(validatePeriods(rows.map((r, i) => (i === 4 ? { ...r, period: 6 } : r)))).not.toEqual([])
    expect(validatePeriods(rows.slice(0, 3))).not.toEqual([])
  })
})

describe('钟点工具', () => {
  it('互相转换', () => {
    expect(toMinutes('08:00')).toBe(480)
    expect(toClock(480)).toBe('08:00')
    expect(toClock(23 * 60 + 59)).toBe('23:59')
    expect(() => toClock(24 * 60)).toThrow()
    expect(() => toMinutes('24:00')).toThrow()
  })

  it('节次写法', () => {
    expect(periodLabel(1, 2)).toBe('1-2节')
    expect(periodLabel(3, 3)).toBe('第3节')
  })
})

afterAll(() => {
  writeEvidence('period_schedules.json', {
    spec: 'SPEC-TM-2',
    total: report.length,
    passed: (report as { pass: boolean }[]).filter((r) => r.pass).length,
    schedules: report,
  })
})
