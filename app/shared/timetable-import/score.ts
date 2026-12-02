/**
 * 字段级准确率（SPEC-TT-2）：识别结果和人工标注的真值逐条比。准确率脚本、测试、AI 核验的对比都用这一套配对。
 *
 * 配对：同一天、节次有重叠的才可能是同一门；候选里按「节次完全一样 > 课程名相似」挑，一条真值只配一条。
 * 计分：每条真值 4 个字段（课程名、教师、周次、教室）。配上了、而且星期和节次完全对，逐字段比：
 *   课程名 / 教师 / 教室：全半角、空格、大小写统一后相同（教师多人时不管顺序）；周次：解析成位图后相同。
 *   配不上、或者节次不对（核对时也得改）→ 这条的 4 个字段都算错。
 * 多认出来的条数单独统计（extra），不扣准确率。
 */
import { parseWeeks } from '../timetable/weeks'
import { norm } from './text'
import type { Field } from './types'

/** 真值 / 识别结果里的一条课 */
export interface CourseRow {
  name: string
  teacher: string
  weeksText: string
  room: string
  weekday: number
  startPeriod: number
  endPeriod: number
}

export function sameTeacher(a: string, b: string): boolean {
  const set = (s: string) => norm(s).split(/[、,，/;；]+/).filter(Boolean).sort().join('|')
  return set(a) === set(b)
}

export function sameWeeks(a: string, b: string): boolean {
  const x = parseWeeks(a)
  const y = parseWeeks(b)
  return x.ok && y.ok ? x.bits === y.bits : norm(a) === norm(b)
}

export function sameField(f: Field, a: string, b: string): boolean {
  if (f === 'teacher') return sameTeacher(a, b)
  if (f === 'weeksText') return sameWeeks(a, b)
  return norm(a) === norm(b)
}

/** 两个字符串的相似度 0–1（编辑距离） */
export function similarity(a: string, b: string): number {
  const x = norm(a)
  const y = norm(b)
  if (!x && !y) return 1
  const m = x.length
  const n = y.length
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)])
  for (let j = 1; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1))
  return 1 - d[m][n] / Math.max(m, n)
}

/** 把 a 里的每一条配到 b 里最像的一条（同一天、节次有重叠）；返回 a 下标 → b 下标 */
export function pairRows(a: CourseRow[], b: CourseRow[]): Map<number, number> {
  const cand: { i: number; j: number; score: number }[] = []
  a.forEach((x, i) =>
    b.forEach((y, j) => {
      if (x.weekday !== y.weekday) return
      if (x.endPeriod < y.startPeriod || y.endPeriod < x.startPeriod) return
      const exact = x.startPeriod === y.startPeriod && x.endPeriod === y.endPeriod ? 1 : 0
      const w = sameWeeks(x.weeksText, y.weeksText) ? 0.5 : 0
      cand.push({ i, j, score: exact * 2 + similarity(x.name, y.name) + w })
    }),
  )
  cand.sort((p, q) => q.score - p.score || p.i - q.i || p.j - q.j)
  const out = new Map<number, number>()
  const usedB = new Set<number>()
  for (const c of cand) {
    if (out.has(c.i) || usedB.has(c.j)) continue
    out.set(c.i, c.j)
    usedB.add(c.j)
  }
  return out
}

export interface Score {
  /** 真值条数 */
  truth: number
  /** 识别出的条数 */
  found: number
  /** 配上且星期、节次完全对的条数 */
  placed: number
  /** 多认出来的（没配上真值的识别结果） */
  extra: number
  /** 各字段对了几个（分母都是 truth） */
  correct: Record<Field, number>
  /** 字段级准确率 = 对的字段数 / (truth × 4) */
  accuracy: number
  /** 错的地方（给人看，便于改规则；证据里只记计数，不记内容） */
  misses: { truth: number; field: Field | 'missing' | 'time' }[]
}

export function scoreRows(truth: CourseRow[], found: CourseRow[]): Score {
  const pairs = pairRows(truth, found)
  const correct: Record<Field, number> = { name: 0, teacher: 0, weeksText: 0, room: 0 }
  const misses: Score['misses'] = []
  let placed = 0
  truth.forEach((t, i) => {
    const j = pairs.get(i)
    if (j === undefined) {
      misses.push({ truth: i, field: 'missing' })
      return
    }
    const f = found[j]
    if (f.startPeriod !== t.startPeriod || f.endPeriod !== t.endPeriod) {
      misses.push({ truth: i, field: 'time' })
      return
    }
    placed++
    for (const k of ['name', 'teacher', 'weeksText', 'room'] as Field[]) {
      if (sameField(k, t[k], f[k])) correct[k]++
      else misses.push({ truth: i, field: k })
    }
  })
  const total = truth.length * 4
  const ok = correct.name + correct.teacher + correct.weeksText + correct.room
  return {
    truth: truth.length,
    found: found.length,
    placed,
    extra: found.length - pairs.size,
    correct,
    accuracy: total ? ok / total : 1,
    misses,
  }
}
