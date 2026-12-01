/**
 * 待办的纯逻辑（app/shared/todo）：一段的状态（含正好在开始 / 结束那一分钟）、截止标注、待办卡拼装、任务列表汇总。
 */
import { describe, expect, it } from 'vitest'
import type { Block, Task } from '@shared/schedule'
import { awaitingConfirm, blockState, buildTodayView, deadlineText, minutesText, relativeDay, summarizeTasks } from '@shared/todo'

const THU = '2026-10-22'
const FRI = '2026-10-23'
const at = (date: string, clock: string) => ({ date, minute: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) })
const blk = (id: number, taskId: number, date: string, a: string, b: string, status: Block['status'] = 'planned'): Block => ({
  id,
  taskId,
  date,
  startMin: at(date, a).minute,
  endMin: at(date, b).minute,
  status,
})
const task = (over: Partial<Task> & Pick<Task, 'id' | 'title' | 'kind'>): Task => ({
  deadline: null,
  estimateMin: 60,
  remainingMin: 60,
  splittable: true,
  minSeg: 30,
  maxSeg: 60,
  preferred: null,
  weekdays: 127,
  status: 'active',
  ...over,
})

describe('blockState：一段相对现在', () => {
  const b = blk(1, 1, THU, '16:10', '17:10')
  it.each([
    ['15:59', 'upcoming'],
    ['16:09', 'upcoming'],
    ['16:10', 'running'],
    ['17:09', 'running'],
    ['17:10', 'awaiting'],
    ['23:59', 'awaiting'],
  ])('%s → %s', (clock, state) => {
    expect(blockState(b, at(THU, clock))).toBe(state)
  })
  it('昨天的没勾 → 等待反馈；明天的 → 未开始；勾了的不论时间都是已完成', () => {
    expect(blockState(b, at(FRI, '07:00'))).toBe('awaiting')
    expect(blockState(blk(2, 1, FRI, '08:00', '09:00'), at(THU, '23:00'))).toBe('upcoming')
    expect(blockState({ ...b, status: 'done' }, at(THU, '15:00'))).toBe('done')
    expect(blockState({ ...b, status: 'done' }, at(FRI, '15:00'))).toBe('done')
  })
})

describe('截止标注', () => {
  it('今天 / 明天 / 后天 / 一周内写星期 / 更远写日期', () => {
    expect(relativeDay(THU, THU)).toBe('今天')
    expect(relativeDay(FRI, THU)).toBe('明天')
    expect(relativeDay('2026-10-24', THU)).toBe('后天')
    expect(relativeDay('2026-10-21', THU)).toBe('昨天')
    expect(relativeDay('2026-10-26', THU)).toBe('周一')
    expect(relativeDay('2026-10-29', THU)).toBe('10月29日 周四')
  })
  it('「明天 18:00 截止」；过了写「已截止」', () => {
    expect(deadlineText({ date: FRI, time: '18:00' }, at(THU, '15:58'))).toBe('明天 18:00 截止')
    expect(deadlineText({ date: THU, time: '18:00' }, at(THU, '17:59'))).toBe('今天 18:00 截止')
    expect(deadlineText({ date: THU, time: '18:00' }, at(THU, '18:00'))).toBe('今天 18:00 已截止')
  })
  it('分钟数', () => {
    expect([minutesText(25), minutesText(60), minutesText(80)]).toEqual(['25 分钟', '1 小时', '1 小时 20 分钟'])
  })
})

describe('buildTodayView', () => {
  const report = task({ id: 1, title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, remainingMin: 120, estimateMin: 120 })
  const words = task({ id: 2, title: '背单词', kind: 'daily', estimateMin: 25, splittable: false })
  const blocks = [
    blk(11, 1, THU, '19:30', '20:30'),
    blk(10, 1, THU, '16:10', '17:10'),
    blk(12, 1, FRI, '08:00', '09:00'),
    blk(20, 2, THU, '07:10', '07:35', 'done'),
    blk(21, 2, '2026-10-21', '07:10', '07:35', 'done'),
  ]

  it('今天的段按时间排，带第几段 / 共几段（作业含别的日子的，每日必做只数当天）；截止标注只列今天有段的作业', () => {
    const v = buildTodayView({ date: THU, tasks: [report, words], blocks, reductions: [], plan: null })
    expect(v.blocks.map((b) => `${b.id} ${b.title} ${b.index}/${b.count}`)).toEqual(['20 背单词 1/1', '10 实验报告 1/3', '11 实验报告 2/3'])
    expect(v.deadlines).toEqual([{ taskId: 1, title: '实验报告', deadline: { date: FRI, time: '18:00' } }])
    expect(v.confirm).toEqual([])
  })

  it('放不下的只列今天的每日必做和可调整活动（作业看风险）；减量建议只列今天的；完成的任务不列', () => {
    const v = buildTodayView({
      date: THU,
      tasks: [report, words, task({ id: 3, title: '旧任务', kind: 'flexible', status: 'done' })],
      blocks: [],
      reductions: [{ taskId: 2, date: FRI, minutes: 10 }],
      plan: {
        risks: [{ taskId: 1, deadline: report.deadline!, remaining: 120, planned: 60, shortfall: 60, freeBeforeDeadline: 80, gap: 40, overdue: false }],
        unplaced: [
          { taskId: 1, date: THU, minutes: 60, reason: 'no_room' },
          { taskId: 2, date: THU, minutes: 25, reason: 'no_room' },
          { taskId: 2, date: FRI, minutes: 25, reason: 'no_room' },
          { taskId: 3, date: THU, minutes: 60, reason: 'no_room' },
        ],
        suggestions: [
          { taskId: 2, date: THU, from: 25, to: 15 },
          { taskId: 2, date: FRI, from: 25, to: 0 },
        ],
      },
    })
    expect(v.risks.map((r) => `${r.title} ${r.shortfall}`)).toEqual(['实验报告 60'])
    expect(v.unplaced.map((u) => `${u.title} ${u.date} ${u.minutes}`)).toEqual([`背单词 ${THU} 25`])
    expect(v.suggestions).toEqual([{ taskId: 2, title: '背单词', kind: 'daily', date: THU, from: 25, to: 15 }])
    expect(v.reductions).toEqual([])
    // 有风险的作业今天没有段也标截止
    expect(v.deadlines.map((d) => d.title)).toEqual(['实验报告'])
  })

  it('剩余扣到 0 的作业、可调整活动等着回答「整个写完了吗」；每日必做不问', () => {
    const tasks = [
      task({ id: 1, title: 'a', kind: 'homework', deadline: { date: FRI, time: '18:00' }, remainingMin: 0 }),
      task({ id: 2, title: 'b', kind: 'daily', remainingMin: 0 }),
      task({ id: 3, title: 'c', kind: 'flexible', remainingMin: 0 }),
      task({ id: 4, title: 'd', kind: 'flexible', remainingMin: 0, status: 'done' }),
    ]
    expect(tasks.map(awaitingConfirm)).toEqual([true, false, true, false])
    expect(buildTodayView({ date: THU, tasks, blocks: [], reductions: [], plan: null }).confirm.map((c) => c.title)).toEqual(['a', 'c'])
  })
})

describe('summarizeTasks', () => {
  it('勾掉的、排在后面的、等待反馈的分开算；每日必做只算今天；带下一段和风险', () => {
    const report = task({ id: 1, title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, remainingMin: 120 })
    const words = task({ id: 2, title: '背单词', kind: 'daily', estimateMin: 25 })
    const blocks = [
      blk(10, 1, THU, '16:10', '17:10', 'done'),
      blk(11, 1, THU, '17:20', '17:50'),
      blk(12, 1, THU, '19:30', '20:30'),
      blk(13, 1, FRI, '08:00', '09:00'),
      blk(20, 2, THU, '07:10', '07:35', 'done'),
      blk(21, 2, '2026-10-21', '07:10', '07:35', 'done'),
    ]
    const risks = [{ taskId: 1, deadline: report.deadline!, remaining: 120, planned: 100, shortfall: 20, freeBeforeDeadline: 0, gap: 0, overdue: false }]
    const [r, w] = summarizeTasks([words, report], blocks, at(THU, '18:00'), risks)
    expect(r).toMatchObject({ doneMin: 60, plannedMin: 120, awaiting: 1, next: { date: THU, startMin: 1170 }, shortfall: 20, confirm: false })
    expect(w).toMatchObject({ doneMin: 25, plannedMin: 0, awaiting: 0, next: null, shortfall: 0 })
  })
})
