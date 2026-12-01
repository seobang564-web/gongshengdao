/**
 * 三轮排程的固定用例（T-P1-03、T-P1-05；SPEC-SC-4）。
 *
 * 开题报告 4.5 的例子按截止优先重算（功能分支.md 第 1 节），并和开题原来的顺序（每日必做在前）对比：
 *   ① 原样重算（15:58 添加报告，背单词早上已经做了）       两种顺序结果一样，也和开题一样
 *   ② 早上 07:00 两个任务一起排                               两种顺序结果一样：背单词用的 25 分钟空闲段作业本来就用不了
 *   ③ 背单词改成 40 分钟                                      两种顺序结果不同
 * 另有 4.8 截止风险的例子、按天分配量、不可分段、每日必做减量、保留的块、已过截止、截止当天、可调整活动。
 * 每个用例都再过一遍独立校验器（check.ts）。设了 GSD_EVIDENCE_DIR 时写 cases.json（npm run evidence:scheduler）。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  checkPlan,
  planSchedule,
  segLen,
  spanText,
  type PlanInput,
  type PlanResult,
  type Task,
} from '@shared/schedule'
import { addDays, type DateStr } from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'
import { FRI, THU, makeInput, m, task } from './helpers/schedule-fixtures'

/** 块写成一行字：日期 时间 任务名 */
function lines(r: PlanResult, input: PlanInput, date?: DateStr): string[] {
  const name = (id: number) => input.tasks.find((t) => t.id === id)?.title ?? `任务${id}`
  return r.blocks
    .filter((b) => !date || b.date === date)
    .map((b) => `${date ? '' : b.date + ' '}${spanText([b.startMin, b.endMin])} ${name(b.taskId)}${b.kept ? '（保留）' : ''}`)
}

const evidence: Record<string, unknown>[] = []
function run(name: string, input: PlanInput, describeText: string, extra: Record<string, unknown> = {}) {
  const result = planSchedule(input)
  const check = checkPlan(input, result)
  evidence.push({
    case: name,
    what: describeText,
    now: `${input.now.date} ${spanText([input.now.minute, input.now.minute]).slice(0, 5)}`,
    tasks: input.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      deadline: t.deadline && `${t.deadline.date} ${t.deadline.time}`,
      estimate: t.estimateMin,
      remaining: t.remainingMin,
      splittable: t.splittable,
      seg: `${t.minSeg}–${t.maxSeg}`,
    })),
    blocks: lines(result, input),
    unplaced: result.unplaced,
    risks: result.risks,
    suggestions: result.suggestions,
    checkViolations: check.violations,
    ...extra,
  })
  expect(check.violations).toEqual([])
  return result
}

const vocab = (min = 25): Task => ({ ...task({ id: 1, kind: 'daily', estimateMin: min }), title: '背单词' })
const report = (p: Partial<Task> = {}): Task => ({
  ...task({ id: 2, kind: 'homework', estimateMin: 120, deadline: { date: FRI, time: '18:00' } }),
  title: '实验报告',
  ...p,
  remainingMin: p.remainingMin ?? p.estimateMin ?? 120,
})

describe('开题 4.5：一份实验报告如何变成两段待办（截止优先重算）', () => {
  it('① 原样重算：15:58 添加报告，背单词早上已排在 07:10–07:35 并勾掉', () => {
    const input = makeInput({
      now: { date: THU, minute: m('15:58') },
      tasks: [vocab(), report()],
      blocks: [{ id: 11, taskId: 1, date: THU, startMin: m('07:10'), endMin: m('07:35'), status: 'done' }],
    })
    const deadlineFirst = run('4.5-①', input, '开题原例：15:58 添加报告（明天 18:00 截止、120 分钟、可分段）')
    const dailyFirst = planSchedule(input, { dailyFirst: true })
    const expected = ['07:10–07:35 背单词（保留）', '16:10–17:10 实验报告', '19:30–20:30 实验报告']
    expect(lines(deadlineFirst, input, THU)).toEqual(expected)
    expect(lines(dailyFirst, input, THU)).toEqual(expected)
    expect(deadlineFirst.risks).toEqual([])
  })

  it('② 早上 07:00 两个任务一起排：报告不进 25 分钟的短空闲段，背单词照样在早上', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [vocab(), report()] })
    const deadlineFirst = run('4.5-②', input, '假设早上就知道两个任务，07:00 一起排')
    const dailyFirst = planSchedule(input, { dailyFirst: true })
    const expected = ['07:10–07:35 背单词', '16:10–17:10 实验报告', '19:30–20:30 实验报告']
    expect(lines(deadlineFirst, input, THU)).toEqual(expected)
    expect(lines(dailyFirst, input, THU)).toEqual(expected)
  })

  it('③ 对照：背单词改成 40 分钟，两种顺序结果不同', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [vocab(40), report()] })
    const deadlineFirst = planSchedule(input)
    const dailyFirst = planSchedule(input, { dailyFirst: true })
    const a = lines(dailyFirst, input, THU)
    const b = lines(deadlineFirst, input, THU)
    // 开题顺序：背单词先占 16:10–16:50，报告被挤成三段（40 + 50 + 30；第二段不切 60，免得剩 20 分钟零头）
    expect(a).toEqual(['16:10–16:50 背单词', '16:50–17:30 实验报告', '19:30–20:20 实验报告', '20:40–21:10 实验报告'])
    // 截止优先：报告两段 60 + 60，背单词放到晚上报告后面
    expect(b).toEqual(['16:10–17:10 实验报告', '19:30–20:30 实验报告', '20:30–21:10 背单词'])
    expect(checkPlan(input, dailyFirst).violations).toEqual([])
    run('4.5-③', input, '对照：背单词改成 40 分钟（早上 25 分钟的空闲放不下）', {
      compare: {
        开题顺序_每日必做在前: a,
        截止优先: b,
        差别: '开题顺序下背单词先占了下午那段，报告被切成三段、最后一段 21:10 才结束；截止优先下报告两段、20:30 就排完，背单词挪到晚上 20:30–21:10。',
      },
    })
  })
})

describe('开题 4.8：截止风险', () => {
  it('报告还剩 60 分钟，明天 18:00 截止，截止前只有一段 20 分钟空闲：gap 40、shortfall 60', () => {
    const input = makeInput({ now: { date: THU, minute: m('23:00') }, tasks: [report({ estimateMin: 120, remainingMin: 60 })] })
    // 明天：早上被临时活动占掉，下午三节课中间只剩 16:10–16:30 一段 20 分钟
    input.days = input.days.map((d) =>
      d.date === FRI
        ? {
            date: FRI,
            courses: [
              { startMin: m('08:00'), endMin: m('11:35'), name: '课1' },
              { startMin: m('14:00'), endMin: m('15:35'), name: '课2' },
              { startMin: m('16:45'), endMin: m('17:35'), name: '课3' },
            ],
            extra: [{ startMin: m('07:00'), endMin: m('07:15'), name: '早自习' }],
          }
        : d,
    )
    const r = run('4.8', input, '开题 4.8 的例子：剩 60 分钟，截止前只有 20 分钟空闲', {
      note: 'gap = 60 − 20 = 40 是开题的缺口（提醒文案「今晚至少要推进 40 分钟」）；shortfall = 60 是按排程实际还差的——20 分钟的空闲短于 30 分钟，放不下作业的一段。',
    })
    expect(r.free.find((f) => f.date === FRI)!.slots.map(spanText)).toEqual(['16:10–16:30', '19:30–23:00'])
    expect(r.risks).toEqual([
      {
        taskId: 2,
        deadline: { date: FRI, time: '18:00' },
        remaining: 60,
        planned: 0,
        shortfall: 60,
        freeBeforeDeadline: 20,
        gap: 40,
        overdue: false,
      },
    ])
  })

  it('已经过了截止：不排，标 overdue', () => {
    const input = makeInput({ now: { date: THU, minute: m('15:58') }, tasks: [report({ deadline: { date: THU, time: '12:00' } })] })
    const r = run('已过截止', input, '截止是今天 12:00，现在 15:58')
    expect(r.blocks).toEqual([])
    expect(r.unplaced).toEqual([{ taskId: 2, date: THU, minutes: 120, reason: 'overdue' }])
    expect(r.risks[0]).toMatchObject({ overdue: true, shortfall: 120 })
  })

  it('今天 17:00 截止：块必须在 17:00 前结束，排不完的报风险', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [report({ estimateMin: 60, deadline: { date: THU, time: '17:00' } })] })
    const r = run('截止当天', input, '今天 17:00 截止、60 分钟，16:10–17:00 只有 50 分钟')
    // 50 分钟里切 50 会剩 10 分钟零头，所以只切 30，剩下的 30 截止前放不下
    expect(lines(r, input, THU)).toEqual(['16:10–16:40 实验报告'])
    expect(r.unplaced).toEqual([{ taskId: 2, date: THU, minutes: 30, reason: 'no_room' }])
    expect(r.risks[0]).toMatchObject({ shortfall: 30, planned: 30 })
  })
})

describe('按天分配量（开题 4.4）', () => {
  it('4 天后截止、120 分钟、空闲充裕：每天 30 分钟', () => {
    const due = addDays(THU, 4)
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [report({ deadline: { date: due, time: '18:00' } })] })
    const r = run('分配量', input, '周一 18:00 截止、120 分钟：截止前 5 天都有空，⌈120 ÷ 5⌉ = 24 → 取整到 30（不少于单段最短）')
    expect(lines(r, input)).toEqual([
      '2026-10-22 16:10–16:40 实验报告',
      '2026-10-23 10:10–10:40 实验报告',
      '2026-10-24 08:10–08:40 实验报告',
      '2026-10-25 08:10–08:40 实验报告',
    ])
    expect(r.risks).toEqual([])
  })

  it('明天截止：今天的量是全部', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [report()] })
    expect(lines(planSchedule(input), input, THU)).toEqual(['16:10–17:10 实验报告', '19:30–20:30 实验报告'])
  })

  it('空闲不充裕（ampleRatio 调到 100）：今天全做', () => {
    const due = addDays(THU, 4)
    const input = makeInput({
      now: { date: THU, minute: m('07:00') },
      tasks: [report({ deadline: { date: due, time: '18:00' } })],
      config: { ampleRatio: 100 },
    })
    expect(lines(planSchedule(input), input, THU)).toEqual(['16:10–17:10 实验报告', '19:30–20:30 实验报告'])
  })
})

describe('分段规则', () => {
  it('段长：剩下的必须还能切开（70 → 40 + 30；80 → 50 + 30），整个任务不到单段最短时可以一段做完', () => {
    expect(segLen(200, 70, 70, 30, 60)).toBe(40)
    expect(segLen(200, 80, 80, 30, 60)).toBe(50)
    expect(segLen(200, 120, 120, 30, 60)).toBe(60)
    expect(segLen(200, 20, 20, 30, 60)).toBe(20)
    expect(segLen(25, 60, 60, 30, 60)).toBeNull() // 空闲不够一段
    expect(segLen(40, 50, 50, 30, 60)).toBeNull() // 切 40 剩 10，切 30 剩 20，都不行
    expect(segLen(200, 30, 120, 30, 60)).toBe(30) // 今天只要 30
    expect(segLen(200, 10, 120, 30, 60)).toBe(30) // 今天的量不到一段，也按一段切
    expect(segLen(200, 155, 155, 25, 25)).toBe(25) // 最短 = 最长 = 25、剩 155：怎么都切不开，照切，最后留 5 分钟
  })

  it('不可分段：找够长的连续空档', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [report({ estimateMin: 90, splittable: false })] })
    const r = run('不可分段', input, '90 分钟不可分段：16:10–17:30 只有 80 分钟，放到晚上')
    expect(lines(r, input, THU)).toEqual(['19:30–21:00 实验报告'])
  })

  it('不可分段放不下：空闲总数够但没有一段够长 → no_contiguous，并报风险', () => {
    const input = makeInput({
      now: { date: THU, minute: m('07:00') },
      tasks: [report({ estimateMin: 240, splittable: false, deadline: { date: THU, time: '23:00' } })],
    })
    const r = run('不可分段放不下', input, '240 分钟不可分段、今天 23:00 截止：空闲共 290 分钟，最长一段 210')
    expect(r.blocks).toEqual([])
    expect(r.unplaced).toEqual([{ taskId: 2, date: THU, minutes: 240, reason: 'no_contiguous' }])
    expect(r.risks[0]).toMatchObject({ shortfall: 240, gap: -75 })
  })
})

describe('每日必做排不下：建议减量，同意后才生效', () => {
  const big = report({ estimateMin: 200, deadline: { date: THU, time: '23:00' } })
  const daily = { ...vocab(40), preferred: 'evening' as const }

  it('作业先排满，背单词 40 分钟放不下 → 建议减到 30（不生效）', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [daily, big] })
    const r = run('减量建议', input, '今天截止的 200 分钟作业先排，背单词（40 分钟、偏好晚上）放不下')
    expect(lines(r, input, THU)).toEqual([
      '16:10–17:10 实验报告',
      '19:30–20:30 实验报告',
      '20:50–21:40 实验报告',
      '22:00–22:30 实验报告',
    ])
    expect(r.suggestions).toEqual([{ taskId: 1, date: THU, from: 40, to: 30 }])
    expect(r.unplaced).toContainEqual({ taskId: 1, date: THU, minutes: 40, reason: 'no_contiguous' })
  })

  it('用户同意减到 30 以后（daily_reduction），按 30 排进 22:30–23:00', () => {
    const input = makeInput({
      now: { date: THU, minute: m('07:00') },
      tasks: [daily, big],
      reductions: [{ taskId: 1, date: THU, minutes: 30 }],
    })
    const r = run('减量生效', input, '同一天，用户同意背单词减到 30 分钟')
    expect(lines(r, input, THU)).toContain('22:30–23:00 背单词')
    expect(r.suggestions).toEqual([])
  })

  it('偏好时段：背单词偏好晚上，有空时放晚上而不是下午', () => {
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [{ ...vocab(30), preferred: 'evening' }] })
    expect(lines(planSchedule(input), input, THU)).toEqual(['19:30–20:00 背单词'])
  })
})

describe('只排当前时刻之后：已过去或已勾选的不动', () => {
  it('进行中的块保留、不重复排；将来没勾的块重算；将来勾掉的块保留并占住时间', () => {
    const other = { ...task({ id: 3, kind: 'flexible', estimateMin: 30 }), title: '考研复习' }
    const input = makeInput({
      now: { date: THU, minute: m('16:20') },
      tasks: [report(), other],
      blocks: [
        { id: 21, taskId: 2, date: THU, startMin: m('16:10'), endMin: m('17:10'), status: 'planned' }, // 已开始
        { id: 22, taskId: 2, date: THU, startMin: m('21:00'), endMin: m('22:00'), status: 'planned' }, // 将来没勾：重算
        { id: 23, taskId: 3, date: THU, startMin: m('19:30'), endMin: m('20:00'), status: 'done' }, // 提前勾掉的
      ],
    })
    const r = run('保留的块', input, '16:20 重排：报告第 1 段进行中，考研复习的 19:30 那段已经提前勾掉')
    expect(lines(r, input, THU)).toEqual([
      '16:10–17:10 实验报告（保留）',
      '19:30–20:00 考研复习（保留）',
      '20:00–21:00 实验报告',
      '21:00–21:30 考研复习',
    ])
    expect(r.blocks.some((b) => b.id === 22)).toBe(false)
  })

  it('过了结束时间还没勾的块（等待反馈）不当作做完，也不自动顺延', () => {
    const input = makeInput({
      now: { date: THU, minute: m('19:00') },
      tasks: [report()],
      blocks: [{ id: 31, taskId: 2, date: THU, startMin: m('16:10'), endMin: m('17:10'), status: 'planned' }],
    })
    const r = run('等待反馈', input, '19:00 重排：16:10–17:10 那段没勾（等待反馈），只再排剩下的 60 分钟')
    expect(lines(r, input, THU)).toEqual(['16:10–17:10 实验报告（保留）', '19:30–20:30 实验报告'])
  })

  it('现在已经过了 23:00：今天不排，从明天开始', () => {
    const input = makeInput({ now: { date: THU, minute: m('23:10') }, tasks: [report()] })
    const r = planSchedule(input)
    expect(r.blocks.every((b) => b.date === FRI)).toBe(true)
    expect(lines(r, input, FRI)).toEqual(['10:10–11:10 实验报告', '13:40–14:40 实验报告'])
  })
})

describe('可调整活动', () => {
  it('只排今天，放进作业和每日必做剩下的空档；放不下的记 no_room、不报风险', () => {
    const flex = { ...task({ id: 3, kind: 'flexible', estimateMin: 600 }), title: '考研复习' }
    const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [vocab(), report(), flex] })
    const r = run('可调整活动', input, '考研复习 600 分钟，排在报告和背单词后面')
    expect(lines(r, input, THU)).toEqual([
      '07:10–07:35 背单词',
      '16:10–17:10 实验报告',
      '19:30–20:30 实验报告',
      '20:30–21:30 考研复习',
      '21:50–22:50 考研复习',
    ])
    expect(r.blocks.filter((b) => b.taskId === 3).every((b) => b.date === THU)).toBe(true)
    expect(r.unplaced).toContainEqual({ taskId: 3, date: THU, minutes: 480, reason: 'no_room' })
    expect(r.risks).toEqual([])
  })
})

describe('校验器自己会不会漏（故意改坏结果，校验器必须报出来）', () => {
  const input = makeInput({ now: { date: THU, minute: m('07:00') }, tasks: [vocab(), report()] })
  const good = planSchedule(input)
  const tamper = (f: (r: PlanResult) => void) => {
    const r = structuredClone(good)
    f(r)
    return checkPlan(input, r).violations
  }

  it('原结果 0 违反', () => {
    expect(checkPlan(input, good).violations).toEqual([])
  })
  it('把一块挪进上课时间 → 报重叠', () => {
    const v = tamper((r) => {
      const b = r.blocks.find((x) => x.taskId === 2)!
      b.startMin = m('09:00')
      b.endMin = m('10:00')
    })
    expect(v.join()).toMatch(/重叠/)
  })
  it('一段超过单段最长 → 报分段', () => {
    const v = tamper((r) => {
      const b = r.blocks.find((x) => x.taskId === 2 && x.startMin === m('19:30'))!
      b.endMin = m('21:00')
    })
    expect(v.join()).toMatch(/单段最长/)
  })
  it('两段挨得太近 → 报间隔', () => {
    const v = tamper((r) => {
      const b = r.blocks.find((x) => x.taskId === 2 && x.startMin === m('19:30'))!
      r.blocks.push({ ...b, startMin: m('20:35'), endMin: m('21:05') })
    })
    expect(v.join()).toMatch(/隔得不够/)
  })
  it('删掉一块、又不报风险 → 报风险不一致', () => {
    const v = tamper((r) => {
      r.blocks = r.blocks.filter((x) => !(x.taskId === 2 && x.startMin === m('19:30')))
    })
    expect(v.join()).toMatch(/风险提示没有/)
  })
})

afterAll(() => {
  writeEvidence('cases.json', {
    spec: ['SPEC-SC-4', 'T-P1-03', 'T-P1-05'],
    order: '截止优先：课程作业（按截止时间从早到晚）→ 每日必做 → 可调整活动（功能分支.md 第 1 节）',
    cases: evidence,
  })
})
