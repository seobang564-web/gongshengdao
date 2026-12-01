/** 周次写法 → 20 位位图（SPEC-TT-3）：开题 3.3 的全部写法 + 边界写法，规范写法往返，确定性。 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ALL_WEEKS, bitsOf, formatWeeks, hasWeek, isValidWeeksBits, parseWeeks, weeksOf } from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'

interface Case {
  input: string
  weeks: number[] | null
  source: string
  note: string
}
const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures/timetable/weeks_cases.json'), 'utf8'),
) as { cases: Case[] }

const results: { input: string; source: string; note: string; expected: number[] | null; actual: unknown; pass: boolean }[] = []

describe('开题 3.3 的写法和边界写法', () => {
  it('用例够数：开题 3.3 的 6 种写法（第3周 / 3周 算两条）、至少 10 条边界写法', () => {
    expect(fixture.cases.filter((c) => c.source === '开题3.3')).toHaveLength(7)
    expect(fixture.cases.filter((c) => c.source === '边界').length).toBeGreaterThanOrEqual(10)
  })

  it.each(fixture.cases)('$input → $note', (c) => {
    const r = parseWeeks(c.input)
    const actual = r.ok ? r.weeks : { error: r.error }
    const pass = c.weeks === null ? !r.ok : r.ok && JSON.stringify(r.weeks) === JSON.stringify(c.weeks)
    results.push({ input: c.input, source: c.source, note: c.note, expected: c.weeks, actual, pass })
    if (c.weeks === null) {
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0)
    } else {
      expect(r).toMatchObject({ ok: true, weeks: c.weeks, bits: bitsOf(c.weeks) })
    }
  })
})

afterAll(() => {
  const passed = results.filter((r) => r.pass).length
  writeEvidence('weeks_cases.json', {
    spec: 'SPEC-TT-3',
    total: results.length,
    passed,
    accuracy: results.length ? passed / results.length : 0,
    cases: results,
  })
})

describe('位图', () => {
  it('第 n 周 ⇔ 第 n−1 位', () => {
    expect(bitsOf([1])).toBe(1)
    expect(bitsOf([20])).toBe(1 << 19)
    expect(bitsOf([1, 3])).toBe(0b101)
    expect(hasWeek(0b101, 3)).toBe(true)
    expect(hasWeek(0b101, 2)).toBe(false)
    expect(hasWeek(ALL_WEEKS, 0)).toBe(false)
    expect(hasWeek(ALL_WEEKS, 21)).toBe(false)
    expect(weeksOf(ALL_WEEKS)).toHaveLength(20)
  })

  it('合法位图是 1 … 2^20−1 的整数', () => {
    expect(isValidWeeksBits(1)).toBe(true)
    expect(isValidWeeksBits(ALL_WEEKS)).toBe(true)
    expect(isValidWeeksBits(0)).toBe(false)
    expect(isValidWeeksBits(ALL_WEEKS + 1)).toBe(false)
    expect(isValidWeeksBits(1.5)).toBe(false)
    expect(isValidWeeksBits('3')).toBe(false)
  })

  it('bitsOf 拒绝超出 1–20 的周次', () => {
    expect(() => bitsOf([0])).toThrow()
    expect(() => bitsOf([21])).toThrow()
  })
})

describe('规范写法', () => {
  it.each([
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], '1-16周'],
    [[1, 3, 5, 7, 9, 11, 13, 15], '1-15周(单)'],
    [[2, 4, 6, 8, 10, 12, 14, 16], '2-16周(双)'],
    [[1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16], '1-8,10-16周'],
    [[3], '3周'],
    [[1, 3, 5, 7, 9, 11, 13, 15, 17, 19], '单周'],
    [[2, 4, 6, 8, 10, 12, 14, 16, 18, 20], '双周'],
    [[1, 3], '1,3周'],
    [[1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 15], '1-8周,11-15周(单)'],
  ])('%j → %s', (weeks, text) => {
    expect(formatWeeks(bitsOf(weeks))).toBe(text)
  })

  it('不合法的位图写成空串', () => {
    expect(formatWeeks(0)).toBe('')
  })

  it('随机 1000 个位图：parseWeeks(formatWeeks(x)) 还原成 x', () => {
    // 固定种子的伪随机（mulberry32），每次跑都是同一批
    let seed = 20261201
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const failures: { bits: number; text: string }[] = []
    for (let i = 0; i < 1000; i++) {
      const bits = 1 + Math.floor(rand() * ALL_WEEKS)
      const text = formatWeeks(bits)
      const back = parseWeeks(text)
      if (!back.ok || back.bits !== bits) failures.push({ bits, text })
    }
    writeEvidence('weeks_roundtrip.json', { samples: 1000, seed: 20261201, failures })
    expect(failures).toEqual([])
  })
})

describe('确定性（SPEC-0-2）', () => {
  it('同一写法解析两次结果一样', () => {
    for (const c of fixture.cases) expect(parseWeeks(c.input)).toEqual(parseWeeks(c.input))
  })
})
