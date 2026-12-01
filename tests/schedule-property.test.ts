/**
 * 排程 200 组随机测试（T-P1-04；SPEC-SC-2、SC-3、SC-4，SPEC-0-2 的排程部分）。
 *
 * 种子 1–200，每组（tests/helpers/schedule-gen.ts）：
 *   SPEC-SC-2  独立校验器（app/shared/schedule/check.ts，逐分钟位图）查新排的块：0 次重叠
 *   SPEC-SC-3  同一输入跑两次（第二次用深拷贝），结果逐字节相同；把输入里的数组顺序打乱再跑，结果也相同：0 差异
 *   SPEC-SC-4  分段规则 0 违反；截止前排不完的作业 100% 有风险提示（shortfall 等于差额）
 * 另外检查覆盖面：200 组里可分段、不可分段、截止紧张、已过截止、跨多天、保留块、减量……各出现了多少次。
 * 设了 GSD_EVIDENCE_DIR 时写 property_200.json（npm run evidence:scheduler）。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { checkPlan, planSchedule, type PlanResult } from '@shared/schedule'
import { writeEvidence } from './helpers/evidence'
import { genCase, shuffleInput } from './helpers/schedule-gen'

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1)

interface Group {
  seed: number
  now: string
  horizonDays: number
  tasks: number
  newBlocks: number
  keptBlocks: number
  risks: number
  unplaced: number
  suggestions: number
  /** 截止前排不完的作业 / 其中有风险提示的 */
  unfinished: number
  unfinishedWithRisk: number
  violations: string[]
  rerunDiff: boolean
  shuffleDiff: boolean
  tags: string[]
}
const groups: Group[] = []

const OVERLAP = /重叠|不在可用空闲|作息窗口|排程范围/
const SEGMENT = /单段|不可分段|隔得不够|短于 \d+ 分钟的空闲段|排多了|截止之后|今天以后/

describe('排程 200 组随机测试', () => {
  it.each(SEEDS)('种子 %i', (seed) => {
    const { input, tags } = genCase(seed)
    const r1 = planSchedule(input)
    const r2 = planSchedule(structuredClone(input))
    const r3 = planSchedule(shuffleInput(input, seed))
    const json = (r: PlanResult) => JSON.stringify(r)
    const check = checkPlan(input, r1)
    const g: Group = {
      seed,
      now: `${input.now.date} ${String(Math.floor(input.now.minute / 60)).padStart(2, '0')}:${String(input.now.minute % 60).padStart(2, '0')}`,
      horizonDays: r1.horizon.length,
      tasks: input.tasks.length,
      newBlocks: check.stats.newBlocks,
      keptBlocks: check.stats.keptBlocks,
      risks: r1.risks.length,
      unplaced: r1.unplaced.length,
      suggestions: r1.suggestions.length,
      unfinished: check.stats.unfinished,
      unfinishedWithRisk: check.stats.unfinishedWithRisk,
      violations: check.violations,
      rerunDiff: json(r1) !== json(r2),
      shuffleDiff: json(r1) !== json(r3),
      tags,
    }
    groups.push(g)
    expect(check.violations).toEqual([])
    expect(g.rerunDiff).toBe(false)
    expect(g.shuffleDiff).toBe(false)
  })

  it('200 组里各种情况都覆盖到了', () => {
    const count = (tag: string) => groups.filter((g) => g.tags.includes(tag)).length
    expect(groups).toHaveLength(200)
    expect(count('homework_splittable')).toBeGreaterThanOrEqual(80)
    expect(count('homework_whole')).toBeGreaterThanOrEqual(30)
    expect(count('homework_huge')).toBeGreaterThanOrEqual(30)
    expect(count('homework_overdue')).toBeGreaterThanOrEqual(10)
    expect(count('homework_multi_day')).toBeGreaterThanOrEqual(50)
    expect(count('block_in_progress') + count('block_waiting_feedback')).toBeGreaterThanOrEqual(20)
    expect(count('block_future_planned')).toBeGreaterThanOrEqual(20)
    expect(groups.filter((g) => g.risks > 0).length).toBeGreaterThanOrEqual(40)
    expect(groups.filter((g) => g.unfinished > 0).length).toBeGreaterThanOrEqual(30)
    expect(groups.filter((g) => g.suggestions > 0).length).toBeGreaterThanOrEqual(10)
  })
})

afterAll(() => {
  if (groups.length === 0) return
  const sum = (f: (g: Group) => number) => groups.reduce((n, g) => n + f(g), 0)
  const allTags = [...new Set(groups.flatMap((g) => g.tags))].sort()
  const violations = groups.flatMap((g) => g.violations)
  const unfinished = sum((g) => g.unfinished)
  const withRisk = sum((g) => g.unfinishedWithRisk)
  writeEvidence('property_200.json', {
    spec: ['SPEC-SC-2', 'SPEC-SC-3', 'SPEC-SC-4', 'SPEC-0-2（排程部分）'],
    method:
      '种子 1–200 生成随机课表、作息、任务和已有的块（tests/helpers/schedule-gen.ts）；每组排程三次（原输入、深拷贝、打乱数组顺序），' +
      '用独立的逐分钟校验器（app/shared/schedule/check.ts）检查结果',
    summary: {
      groups: groups.length,
      passedGroups: groups.filter((g) => g.violations.length === 0 && !g.rerunDiff && !g.shuffleDiff).length,
      newBlocks: sum((g) => g.newBlocks),
      keptBlocks: sum((g) => g.keptBlocks),
      overlaps: violations.filter((x) => OVERLAP.test(x)).length,
      rerunDiffs: groups.filter((g) => g.rerunDiff).length,
      shuffleDiffs: groups.filter((g) => g.shuffleDiff).length,
      segmentRuleViolations: violations.filter((x) => SEGMENT.test(x)).length,
      otherViolations: violations.filter((x) => !OVERLAP.test(x) && !SEGMENT.test(x)).length,
      unfinishedHomework: unfinished,
      unfinishedWithRisk: withRisk,
      riskCoverage: unfinished === 0 ? '无' : `${withRisk}/${unfinished}`,
      risks: sum((g) => g.risks),
      unplacedEntries: sum((g) => g.unplaced),
      dailySuggestions: sum((g) => g.suggestions),
    },
    coverage: {
      ...Object.fromEntries(allTags.map((t) => [t, groups.filter((g) => g.tags.includes(t)).length])),
      groups_with_risk: groups.filter((g) => g.risks > 0).length,
      groups_with_unfinished: groups.filter((g) => g.unfinished > 0).length,
      groups_with_suggestion: groups.filter((g) => g.suggestions > 0).length,
    },
    groups: groups.sort((a, b) => a.seed - b.seed),
  })
})
