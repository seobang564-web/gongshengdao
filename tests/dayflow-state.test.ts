/**
 * 一天的日程状态（14 号分支）：dayStateAt 的优先级、合并、提前勾掉、since / until，和一整天的时间线。
 * 设了 GSD_EVIDENCE_DIR 时把示例一天的时间线写成 day_timeline.json（npm run evidence:dayflow）。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { dayStateAt, dayTimeline, mergeIntervals, minuteToMs, type DayFlowInput } from '@shared/dayflow'

const h = (hh: number, mm = 0) => hh * 60 + mm
const base: Omit<DayFlowInput, 'now'> = {
  dayStart: h(7),
  dayEnd: h(23),
  // 早八两节（中间 10 分钟课间）、下午一节
  courses: [
    { startMin: h(8), endMin: h(8, 45) },
    { startMin: h(8, 55), endMin: h(9, 40) },
    { startMin: h(14), endMin: h(15, 35) },
  ],
  blocks: [
    { startMin: h(10), endMin: h(10, 30), status: 'done', kind: 'daily' },
    { startMin: h(19), endMin: h(20), status: 'planned', kind: 'homework' },
    { startMin: h(20, 10), endMin: h(21), status: 'planned', kind: 'homework' },
    { startMin: h(16), endMin: h(17), status: 'planned', kind: 'flexible' },
  ],
}
const at = (minute: number, patch: Partial<DayFlowInput> = {}) => dayStateAt({ ...base, now: { date: '2026-12-14', minute }, ...patch })

describe('日程状态', () => {
  it('优先级与各状态', () => {
    expect(at(h(3)).state).toBe('sleep')
    expect(at(h(7, 5)).state).toBe('wake')
    expect(at(h(7, 30)).state).toBe('idle')
    expect(at(h(8, 10)).state).toBe('class')
    expect(at(h(8, 50)).state).toBe('class') // 课间 10 分钟合并
    expect(at(h(10, 10)).state).toBe('idle') // 勾掉了
    expect(at(h(16, 30)).state).toBe('idle') // 可调整活动不算学习
    expect(at(h(19, 30)).state).toBe('study')
    expect(at(h(20, 5)).state).toBe('study') // 两段隔 10 分钟合并
    expect(at(h(23, 30)).state).toBe('sleep')
  })

  it('睡觉时段里有课：去上课', () => {
    const r = at(h(6, 30), { courses: [{ startMin: h(6), endMin: h(7, 30) }] })
    expect(r).toMatchObject({ state: 'class', since: h(6), until: h(7, 30) })
  })

  it('since / until：课间合并后的整段；学习合并；昨晚开始睡到今早', () => {
    expect(at(h(8, 50))).toMatchObject({ since: h(8), until: h(9, 40), why: 'course' })
    expect(at(h(19, 30))).toMatchObject({ since: h(19), until: h(21), why: 'block' })
    expect(at(h(3))).toMatchObject({ since: h(23) - 1440, until: h(7), why: 'night' })
    expect(at(h(23, 30))).toMatchObject({ since: h(23), until: 1440 + h(7) })
    expect(at(h(7, 5))).toMatchObject({ since: h(7), until: h(7, 20) })
  })

  it('提前勾掉正在进行的段：马上不算学习', () => {
    const blocks = base.blocks.map((b) => (b.startMin === h(19) ? { ...b, status: 'done' as const } : b))
    expect(at(h(19, 30), { blocks }).state).toBe('idle')
  })

  it('不再安排写 24:00：到半夜之前都不算睡', () => {
    expect(at(h(23, 59), { dayEnd: 1440 })).toMatchObject({ state: 'idle', until: 1440 })
  })

  it('合并区间、分钟换时间戳', () => {
    expect(mergeIntervals([{ startMin: 50, endMin: 60 }, { startMin: 0, endMin: 10 }, { startMin: 30, endMin: 40 }], 20)).toEqual([[0, 60]])
    expect(mergeIntervals([{ startMin: 0, endMin: 10 }, { startMin: 31, endMin: 40 }], 20)).toEqual([[0, 10], [31, 40]])
    expect(new Date(minuteToMs('2026-12-14', -60)).getDate()).toBe(13)
    expect(new Date(minuteToMs('2026-12-14', 1440 + 7 * 60)).getHours()).toBe(7)
    expect(new Date(minuteToMs('2026-12-14', 1440 + 7 * 60)).getDate()).toBe(15)
  })
})

const timeline = dayTimeline({ ...base, date: '2026-12-14' })
describe('一整天的时间线', () => {
  it('按分钟走一遍：状态段首尾相接、覆盖整天', () => {
    expect(timeline[0]!.from).toBe(0)
    expect(timeline.at(-1)!.to).toBe(1440)
    for (let i = 1; i < timeline.length; i++) expect(timeline[i]!.from).toBe(timeline[i - 1]!.to)
    expect(timeline.map((x) => x.state)).toEqual(['sleep', 'wake', 'idle', 'class', 'idle', 'class', 'idle', 'study', 'idle', 'sleep'])
  })
})

afterAll(() => {
  const dir = process.env.GSD_EVIDENCE_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  writeFileSync(
    join(dir, 'day_timeline.json'),
    JSON.stringify({ note: '示例一天（作息 07:00–23:00，早八两节、下午一节，晚上两段作业，一段已勾的每日必做、一段可调整活动）', timeline: timeline.map((x) => ({ from: clock(x.from), to: clock(x.to), state: x.state, why: x.why })) }, null, 2) + '\n',
  )
})
