/**
 * 临时活动与重排确认（6 号分支，T-P1-07，SPEC-SC-6）：出方案不写库，确认才生效。
 *
 * SPEC-SC-6 的 3 个插入场景（每个都查「出方案前后整个库一模一样」和「确认后排得对、独立校验器 0 违反」）：
 *   1. 开题 4.6：报告第 2 段 19:30–20:30 撞上班会 19:30–20:00 → 建议 20:10–21:10（班会结束 + 10 分钟缓冲）
 *   2. 明天的社团招新同时压到背单词和作业的一段（跨天、两类任务一起挪）
 *   3. 晚自习占满今晚，报告第 2 段放不下 → 方案列出放不下和截止风险
 * 另外：暂不调整（钉住、标红、以后重排不动、可以重新安排）、调课冲突（补课、撤销停课）、每日必做减量、
 * 没有冲突直接生效、放弃、方案过时、方案过期、已经开始的段挪不了、录入检查。
 * 12-25 补（对抗组 12-21 验收报告列的三类未覆盖情形）：同时有几条方案、出方案以后只有缺口变了、跨午夜。
 * 设了 GSD_EVIDENCE_DIR 时把逐步结果写进 spec_sc_6.json（npm run evidence:reschedule）；
 * 里面的 passed 按这个文件每个测试的实际结果写，有一个没过就是 false。
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { proposalLines, type Change, type Proposal } from '@shared/reschedule'
import { checkPlan, planSchedule, spanText } from '@shared/schedule'
import { buildPlanInput, listBlocks, listEvents, listReductions, listTasks, toNow } from '../app/main/db/schedule'
import { getDay, listCourses } from '../app/main/db/timetable'
import type { Db } from '../app/main/db'
import { writeEvidence } from './helpers/evidence'
import { FRI, THU, todoEnv, type TodoEnv } from './helpers/todo-env'

const SAT = '2026-10-24'

const envs: TodoEnv[] = []
function env() {
  const e = todoEnv()
  envs.push(e)
  return e
}
/** 这个文件每个测试的实际结果，写证据时用（不能写死「通过」） */
const outcome = { total: 0, failed: [] as string[] }
afterEach(({ task }) => {
  for (const e of envs.splice(0)) e.close()
  outcome.total += 1
  if (task.result?.state !== 'pass') outcome.failed.push(task.name)
})

/** 库里全部的表（按 sqlite_master 列，不是手写的名单） */
function tableNames(db: Db): string[] {
  return db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).map((r) => r.name)
}

/** 整个库原样倒出来，每张表的行排好序（「确认前日程不变」就比它） */
function snapshot(db: Db): string {
  return JSON.stringify(tableNames(db).map((t) => [t, db.all(`SELECT * FROM "${t}"`).map((r) => JSON.stringify(r)).sort()]))
}

/** 库里的块写成「2026-10-22 19:30–20:30 实验报告 planned」，钉住的加「钉住」 */
function lines(e: TodoEnv): string[] {
  const title = new Map(listTasks(e.db).map((t) => [t.id, t.title]))
  return listBlocks(e.db).map((b) => `${b.date} ${spanText([b.startMin, b.endMin])} ${title.get(b.taskId)} ${b.status}${b.pinned ? ' 钉住' : ''}`)
}

/** 现在的库再排一次：独立校验器 0 违反，而且排出来和库里一样（确认后的安排是稳定的，不会下次重排又挪） */
function settled(e: TodoEnv, clock: Date) {
  const input = buildPlanInput(e.db, toNow(clock))
  const result = planSchedule(input)
  const report = checkPlan(input, result)
  const key = (b: { taskId: number; date: string; startMin: number; endMin: number }) => `${b.taskId}|${b.date}|${b.startMin}|${b.endMin}`
  const inDb = listBlocks(e.db)
    .filter((b) => result.horizon.includes(b.date))
    .map(key)
    .sort()
  return { violations: report.violations, stable: JSON.stringify(result.blocks.map(key).sort()) === JSON.stringify(inDb) }
}

/** 生成方案，同时检查库一点没变 */
function propose(e: TodoEnv, change: Change): Proposal {
  snapshotTables = tableNames(e.db)
  const before = snapshot(e.db)
  const p = e.reschedule.propose(change)
  expect(snapshot(e.db)).toBe(before)
  return p
}

const evidence: Record<string, unknown>[] = []
/** 快照比过哪些表（写进证据） */
let snapshotTables: string[] = []
function record(name: string, data: Record<string, unknown>) {
  evidence.push({ name, ...data })
}
afterAll(() => {
  writeEvidence('spec_sc_6.json', {
    what: 'SPEC-SC-6 临时活动插入时给出重排方案，用户确认后才生效。第 8 周周四（开题 4.3 的课表与默认作息），主进程逻辑（RescheduleService + TodoService + 内存库）里逐步操作',
    rule: '每个场景：生成方案前后对整个库做快照比对（库里全部的表，见 tables），必须一字不差；确认后再排一次，独立校验器 0 违反、和库里一致',
    passed: outcome.total > 0 && outcome.failed.length === 0,
    tests: outcome.total,
    failed: outcome.failed,
    tables: snapshotTables,
    cases: evidence,
  })
})

/** 开题 4.5：15:58 录入实验报告（明天 18:00 截止、120 分钟、可分段）→ 16:10–17:10、19:30–20:30 */
function report(e: TodoEnv) {
  e.at(THU, '15:58')
  return e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120, splittable: true })
}
const CLASS_MEETING: Change = { kind: 'add_event', event: { title: '班会', date: THU, start: '19:30', end: '20:00' } }

describe('SPEC-SC-6 场景 1：开题 4.6 班会与报告第 2 段冲突（固定用例）', () => {
  it('18:00 加班会 19:30–20:00 → 方案：第 2 段 19:30–20:30 → 20:10–21:10；确认前库不变，确认后照方案写', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const beforeLines = lines(e)
    expect(beforeLines).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 19:30–20:30 实验报告 planned`])

    const p = propose(e, CLASS_MEETING)
    expect(p.needsConfirm).toBe(true)
    expect(p.moves).toEqual([
      expect.objectContaining({ title: '实验报告', seg: '第 2 段', from: expect.objectContaining({ date: THU, startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }), to: { date: THU, startMin: 20 * 60 + 10, endMin: 21 * 60 + 10 } }),
    ])
    expect(p.conflicts.map((c) => c.with)).toEqual(['班会 19:30–20:00'])
    expect(p.removed).toEqual([])
    expect(p.unplaced).toEqual([])
    const card = proposalLines(p)
    expect(card).toEqual({
      before: ['实验报告 第 2 段 19:30–20:30（和「班会 19:30–20:00」冲突）'],
      beforeClash: [true],
      cause: { label: '新增活动', text: '班会 19:30–20:00' },
      after: ['实验报告 第 2 段 → 20:10–21:10'],
      notes: [],
    })
    // 还没确认：库里没有班会，第 2 段还在原地
    expect(listEvents(e.db)).toEqual([])
    expect(lines(e)).toEqual(beforeLines)

    const r = e.reschedule.confirm(p.id)
    expect(r.ok).toBe(true)
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 20:10–21:10 实验报告 planned`])
    expect(listEvents(e.db).map((x) => `${x.title} ${x.start}–${x.end}`)).toEqual(['班会 19:30–20:00'])
    if (r.ok) expect(r.applied.eventId).toBe(listEvents(e.db)[0].id)
    const s = settled(e, new Date(`${THU}T18:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    // 待办卡：班会一行，没有标红的段
    const view = e.todo.today()
    expect(view.events.map((x) => x.title)).toEqual(['班会'])
    expect(view.blocks.map((b) => b.conflict)).toEqual([null, null])
    // 同一个方案不能再确认一次
    expect(e.reschedule.confirm(p.id)).toEqual({ ok: false, reason: 'expired' })
    record('场景 1：开题 4.6 班会（确认调整）', { now: `${THU} 18:00`, before: beforeLines, card, after: lines(e), check: s })
  })

  it('点「暂不调整」：班会照样加，第 2 段留在 19:30–20:30、钉住、待办卡标红；以后勾别的段重排也不动它；之后可以「重新安排」', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const p = propose(e, CLASS_MEETING)
    const r = e.reschedule.keep(p.id)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.pinned).toHaveLength(1)
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 19:30–20:30 实验报告 planned 钉住`])
    expect(listEvents(e.db)).toHaveLength(1)
    const view = e.todo.today()
    expect(view.blocks.map((b) => [b.pinned, b.conflict])).toEqual([
      [false, null],
      [true, '班会 19:30–20:00'],
    ])
    const kept = lines(e)

    // 18:05 勾掉第 1 段（会重排）：第 2 段还在原地
    e.at(THU, '18:05')
    e.todo.check(view.blocks[0].id)
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 done`, `${THU} 19:30–20:30 实验报告 planned 钉住`])
    // 再录一个任务（又会重排）：还是不动
    e.todo.saveTask({ title: '考研复习', kind: 'flexible', estimateMin: 30 })
    expect(lines(e)).toContain(`${THU} 19:30–20:30 实验报告 planned 钉住`)
    expect(settled(e, new Date(`${THU}T18:05:00`)).violations).toEqual([])

    // 标红的段点「重新安排」：方案把它挪到班会之后，确认后解开钉住
    const second = e.todo.today().blocks.find((b) => b.pinned)!
    const q = propose(e, { kind: 'resolve', blockIds: [second.id] })
    expect(q.needsConfirm).toBe(true)
    expect(proposalLines(q).cause).toEqual({ label: '冲突', text: '19:30–20:30 和「班会 19:30–20:00」冲突' })
    // 报告截止更早，排在前面；后来录的考研复习跟着往后挪一格（卡片上一起列出来）
    expect(q.moves.map((m) => `${m.title} → ${spanText([m.to.startMin, m.to.endMin])}`)).toEqual(['实验报告 → 20:10–21:10', '考研复习 → 21:10–21:40'])
    // 卡片上只有冲突的那段标红，连带挪动的考研复习不标
    expect(proposalLines(q).beforeClash).toEqual([true, false])
    expect(e.reschedule.confirm(q.id).ok).toBe(true)
    expect(lines(e)).toContain(`${THU} 20:10–21:10 实验报告 planned`)
    expect(lines(e).some((l) => l.includes('钉住'))).toBe(false)
    expect(e.todo.today().blocks.every((b) => b.conflict === null)).toBe(true)
    record('场景 1：开题 4.6 班会（暂不调整 → 之后重新安排）', { now: `${THU} 18:00`, card: proposalLines(p), afterKeep: kept, resolve: proposalLines(q), afterResolve: lines(e) })
  })
})

describe('SPEC-SC-6 场景 2：明天的活动同时压到每日必做和作业（跨天、多段）', () => {
  function setup() {
    const e = env()
    report(e)
    e.at(THU, '21:00')
    e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25, preferred: 'morning' })
    e.todo.saveTask({ title: '数据结构作业', kind: 'homework', deadline: { date: SAT, time: '12:00' }, estimateMin: 90, splittable: true })
    return e
  }

  it('明天 07:00–10:00 社团招新 → 背单词、作业第 2 段一起挪到 10 点以后；确认前库不变，确认后照方案写', () => {
    const e = setup()
    const beforeLines = lines(e)
    expect(beforeLines).toContain(`${FRI} 07:10–07:35 背单词 planned`)
    expect(beforeLines).toContain(`${FRI} 08:10–09:10 数据结构作业 planned`)

    const p = propose(e, { kind: 'add_event', event: { title: '社团招新', date: FRI, start: '07:00', end: '10:00' } })
    const card = proposalLines(p)
    expect(card.cause).toEqual({ label: '新增活动', text: '社团招新 明天 07:00–10:00' })
    expect(card.before).toEqual([
      '背单词 明天 07:10–07:35（和「社团招新 07:00–10:00」冲突）',
      '数据结构作业 第 2 段 明天 08:10–09:10（和「社团招新 07:00–10:00」冲突）',
    ])
    expect(card.after).toEqual(['背单词 → 明天 11:10–11:35', '数据结构作业 第 2 段 → 明天 10:10–11:10'])
    // 和作息重叠只提醒、不拦
    expect(p.warnings).toEqual(['和「起床洗漱 07:00–07:10」时间重叠', '和「早饭、去教室 07:35–08:00」时间重叠'])
    expect(lines(e)).toEqual(beforeLines)

    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    const after = lines(e)
    expect(after).toContain(`${FRI} 11:10–11:35 背单词 planned`)
    expect(after).toContain(`${FRI} 10:10–11:10 数据结构作业 planned`)
    expect(after.filter((l) => l.startsWith(FRI) && (l.includes('07:10') || l.includes('08:10')))).toEqual([])
    // 今天的段没动
    expect(after.filter((l) => l.startsWith(THU))).toEqual(beforeLines.filter((l) => l.startsWith(THU)))
    const s = settled(e, new Date(`${THU}T21:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('场景 2：明天的社团招新（跨天、多段）', { now: `${THU} 21:00`, before: beforeLines, card, after, check: s })
  })
})

describe('SPEC-SC-6 场景 3：活动挤掉了截止前的空闲，放不下', () => {
  it('明天白天运动会（不冲突，直接生效）→ 今晚再加晚自习 19:30–23:00：第 2 段放不下、截止前差 60 分钟；确认后风险照方案出现', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    // 明天的运动会不碰任何段：needsConfirm = false，直接确认
    const first = propose(e, { kind: 'add_event', event: { title: '运动会', date: FRI, start: '07:00', end: '17:30' } })
    expect(first.needsConfirm).toBe(false)
    expect(proposalLines(first).before).toEqual(['没有要挪的安排'])
    expect(e.reschedule.confirm(first.id).ok).toBe(true)
    const beforeLines = lines(e)

    const p = propose(e, { kind: 'add_event', event: { title: '晚自习', date: THU, start: '19:30', end: '23:00' } })
    expect(p.moves).toEqual([])
    expect(p.removed).toEqual([expect.objectContaining({ title: '实验报告', seg: '第 2 段' })])
    expect(p.risks).toEqual([expect.objectContaining({ title: '实验报告', shortfall: 60 })])
    const card = proposalLines(p)
    expect(card.after).toEqual(['实验报告 第 2 段 放不下了'])
    expect(card.notes).toEqual(['「实验报告」截止前还差 1 小时排不进去。'])
    expect(lines(e)).toEqual(beforeLines)
    expect(e.todo.today().risks).toEqual([])

    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`])
    expect(e.todo.today().risks).toEqual([expect.objectContaining({ title: '实验报告', shortfall: 60 })])
    const s = settled(e, new Date(`${THU}T18:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('场景 3：晚自习挤掉报告第 2 段（放不下、截止风险）', { now: `${THU} 18:00`, before: beforeLines, card, after: lines(e), check: s })
  })
})

describe('调课引起的冲突也走方案 → 确认', () => {
  it('明天补一次高数（1-2 节）压到作业第 2 段 → 方案挪到补课结束 + 路程休息之后；确认后调课和新安排一起写进库', () => {
    const e = env()
    report(e)
    e.at(THU, '21:00')
    e.todo.saveTask({ title: '数据结构作业', kind: 'homework', deadline: { date: SAT, time: '12:00' }, estimateMin: 90, splittable: true })
    const math = listCourses(e.db).find((c) => c.name === '高等数学')!
    const beforeLines = lines(e)
    expect(beforeLines).toContain(`${FRI} 08:10–09:10 数据结构作业 planned`)

    const p = propose(e, { kind: 'add_override', override: { action: 'makeup', date: FRI, courseId: math.id, newStart: 1, newEnd: 2, newRoom: 'A203' } })
    const card = proposalLines(p)
    expect(card.cause.label).toBe('调课')
    expect(card.cause.text).toContain('补课')
    expect(card.before).toEqual(['数据结构作业 第 2 段 明天 08:10–09:10（和「高等数学 08:00–09:35」冲突）'])
    expect(card.after).toEqual(['数据结构作业 第 2 段 → 明天 10:10–11:10'])
    // 确认前：明天还没有补课
    expect(getDay(e.db, FRI).courses).toEqual([])
    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(getDay(e.db, FRI).courses.map((c) => c.name)).toEqual(['高等数学'])
    expect(lines(e)).toContain(`${FRI} 10:10–11:10 数据结构作业 planned`)
    const s = settled(e, new Date(`${THU}T21:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('调课：明天补课压到作业', { now: `${THU} 21:00`, before: beforeLines, card, after: lines(e), check: s })
  })

  it('撤销停课 = 课回来了：物理实验停课后排进去的作业，撤销停课时出方案挪开', () => {
    const e = env()
    e.at(THU, '07:00')
    const lab = listCourses(e.db).find((c) => c.name === '大学物理实验')!
    const slot = lab.slots[0]
    const cancel = propose(e, { kind: 'add_override', override: { action: 'cancel', date: THU, slotId: slot.id } })
    expect(cancel.needsConfirm).toBe(false) // 还没有任务，什么都不用挪
    const r = e.reschedule.confirm(cancel.id)
    expect(r.ok).toBe(true)
    const overrideId = r.ok ? r.applied.overrideId! : 0
    e.todo.saveTask({ title: '实验预习', kind: 'homework', deadline: { date: THU, time: '23:00' }, estimateMin: 60, splittable: false })
    expect(lines(e)).toEqual([`${THU} 13:40–14:40 实验预习 planned`])

    const p = propose(e, { kind: 'remove_override', id: overrideId })
    const card = proposalLines(p)
    expect(card.cause).toEqual({ label: '撤销调课', text: expect.stringContaining('停课') })
    expect(card.before).toEqual(['实验预习 13:40–14:40（和「大学物理实验 14:00–15:35」冲突）'])
    expect(card.after).toEqual(['实验预习 → 16:10–17:10'])
    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(getDay(e.db, THU).courses.map((c) => c.name)).toContain('大学物理实验')
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验预习 planned`])
    expect(settled(e, new Date(`${THU}T07:00:00`)).violations).toEqual([])
    record('调课：撤销停课，课回来了', { now: `${THU} 07:00`, card, after: lines(e) })
  })
})

describe('每日必做减量也走方案 → 确认', () => {
  /** 今天只到 17:30：报告 16:10–17:15，剩 15 分钟，背单词 25 分钟放不下 → 建议减到 15 */
  function setup() {
    const e = env()
    e.at(THU, '15:58')
    e.todo.setConfig({ dayEnd: '17:30' })
    e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: THU, time: '17:40' }, estimateMin: 65, maxSeg: 80 })
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    return { e, d }
  }

  it('同意减量：方案「25 → 15 分钟，排进 17:15–17:30」；确认前不写 daily_reduction，确认后写进去、排上', () => {
    const { e, d } = setup()
    const s0 = e.todo.today().suggestions
    expect(s0).toEqual([expect.objectContaining({ taskId: d.id, from: 25, to: 15 })])
    const p = propose(e, { kind: 'reduce_daily', taskId: d.id, date: THU, minutes: 15 })
    expect(p.needsConfirm).toBe(true)
    const card = proposalLines(p)
    expect(card).toEqual({
      before: ['背单词 今天 25 分钟'],
      beforeClash: [false],
      cause: { label: '减量', text: '今天的空闲排不下「背单词」的 25 分钟（差 25 分钟）' },
      after: ['背单词 今天减到 15 分钟', '背单词 排进 17:15–17:30'],
      notes: [],
    })
    expect(listReductions(e.db)).toEqual([])
    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(listReductions(e.db)).toEqual([{ taskId: d.id, date: THU, minutes: 15 }])
    expect(lines(e)).toContain(`${THU} 17:15–17:30 背单词 planned`)
    const view = e.todo.today()
    expect(view.suggestions).toEqual([])
    expect(view.unplaced).toEqual([])
    expect(settled(e, new Date(`${THU}T15:58:00`)).violations).toEqual([])
    record('减量：背单词 25 → 15 分钟', { now: `${THU} 15:58`, card, after: lines(e), reductions: listReductions(e.db) })
  })

  it('暂不调整：什么都不写，建议还在', () => {
    const { e, d } = setup()
    const before = snapshot(e.db)
    const p = propose(e, { kind: 'reduce_daily', taskId: d.id, date: THU, minutes: 15 })
    const r = e.reschedule.keep(p.id)
    expect(r).toMatchObject({ ok: true, pinned: [] })
    expect(snapshot(e.db)).toBe(before)
    expect(e.todo.today().suggestions).toHaveLength(1)
  })

  it('录入检查：只能减每日必做、只能往少里减、不能给昨天减', () => {
    const { e, d } = setup()
    const hw = listTasks(e.db).find((t) => t.kind === 'homework')!
    expect(() => e.reschedule.propose({ kind: 'reduce_daily', taskId: hw.id, date: THU, minutes: 10 })).toThrow('只有进行中的每日必做能减量')
    expect(() => e.reschedule.propose({ kind: 'reduce_daily', taskId: d.id, date: THU, minutes: 25 })).toThrow('要比现在的 25 分钟少')
    expect(() => e.reschedule.propose({ kind: 'reduce_daily', taskId: d.id, date: '2026-10-21', minutes: 10 })).toThrow('只能给今天以后减量')
  })
})

describe('其他情况', () => {
  it('不冲突的活动 needsConfirm = false，确认后直接加上', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const before = lines(e)
    const p = propose(e, { kind: 'add_event', event: { title: '取快递', date: THU, start: '21:30', end: '22:00' } })
    expect(p.needsConfirm).toBe(false)
    expect([p.moves, p.removed, p.added, p.conflicts]).toEqual([[], [], [], []])
    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(lines(e)).toEqual(before)
    expect(listEvents(e.db).map((x) => x.title)).toEqual(['取快递'])
  })

  it('放弃：什么都不写，之后这个方案也确认不了', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const before = snapshot(e.db)
    const p = propose(e, CLASS_MEETING)
    expect(e.reschedule.discard(p.id)).toBe(true)
    expect(snapshot(e.db)).toBe(before)
    expect(e.reschedule.confirm(p.id)).toEqual({ ok: false, reason: 'expired' })
    expect(e.reschedule.keep(p.id)).toEqual({ ok: false, reason: 'expired' })
  })

  it('方案过时：出方案以后报告改成 150 分钟，再点确认 → 不写，带回新方案；确认新方案才生效', () => {
    const e = env()
    const t = report(e)
    e.at(THU, '18:00')
    const p = propose(e, CLASS_MEETING)
    e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 150, remainingMin: 150, id: t.id })
    const mid = snapshot(e.db)
    const r = e.reschedule.confirm(p.id)
    expect(r.ok).toBe(false)
    if (r.ok || r.reason !== 'stale') throw new Error('应该是 stale')
    expect(snapshot(e.db)).toBe(mid)
    expect(listEvents(e.db)).toEqual([])
    expect(r.proposal.id).not.toBe(p.id)
    expect(e.reschedule.confirm(r.proposal.id).ok).toBe(true)
    expect(listEvents(e.db)).toHaveLength(1)
    expect(settled(e, new Date(`${THU}T18:00:00`)).violations).toEqual([])
  })

  it('方案 1 小时后过期', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const p = propose(e, CLASS_MEETING)
    e.at(THU, '19:01')
    expect(e.reschedule.confirm(p.id)).toEqual({ ok: false, reason: 'expired' })
  })

  it('冲突的段已经开始了：挪不了，方案里列在 stuck，卡片说明', () => {
    const e = env()
    report(e)
    e.at(THU, '19:40')
    const p = propose(e, { kind: 'add_event', event: { title: '临时开会', date: THU, start: '19:45', end: '20:15' } })
    expect(p.moves).toEqual([])
    expect(p.stuck.map((c) => c.title)).toEqual(['实验报告'])
    expect(p.needsConfirm).toBe(true)
    const card = proposalLines(p)
    expect(card.before).toEqual(['实验报告 第 2 段 19:30–20:30（已经开始，和「临时开会 19:45–20:15」冲突）'])
    expect(card.notes[0]).toContain('已经开始了，没法自动挪')
    e.reschedule.keep(p.id)
    expect(e.todo.today().blocks.find((b) => b.startMin === 19 * 60 + 30)?.conflict).toBe('临时开会 19:45–20:15')
  })

  it('取消活动：腾出来的时间，排程会把后面的段往前提，同样先出方案', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    e.reschedule.confirm(e.reschedule.propose(CLASS_MEETING).id)
    expect(lines(e)).toContain(`${THU} 20:10–21:10 实验报告 planned`)
    const ev = listEvents(e.db)[0]
    const p = propose(e, { kind: 'remove_event', id: ev.id })
    expect(proposalLines(p)).toMatchObject({ cause: { label: '取消活动', text: '班会 19:30–20:00' }, after: ['实验报告 第 2 段 → 19:30–20:30'] })
    expect(e.reschedule.confirm(p.id).ok).toBe(true)
    expect(listEvents(e.db)).toEqual([])
    expect(lines(e)).toContain(`${THU} 19:30–20:30 实验报告 planned`)
  })

  it('录入检查：已经结束的活动不让加，进行中的可以；结束要晚于开始；删不存在的活动报错', () => {
    const e = env()
    e.at(THU, '18:00')
    expect(() => e.reschedule.propose({ kind: 'add_event', event: { title: '下午的会', date: THU, start: '14:00', end: '15:00' } })).toThrow('已经结束了')
    expect(() => e.reschedule.propose({ kind: 'add_event', event: { title: '班会', date: THU, start: '20:00', end: '19:30' } })).toThrow('结束要晚于开始')
    expect(() => e.reschedule.propose({ kind: 'add_event', event: { title: ' ', date: THU, start: '20:00', end: '21:00' } })).toThrow('名称不能为空')
    expect(e.reschedule.propose({ kind: 'add_event', event: { title: '散步', date: THU, start: '17:50', end: '18:30' } }).kind).toBe('add_event')
    expect(() => e.reschedule.propose({ kind: 'remove_event', id: 99 })).toThrow('已经不在了')
    expect(() => e.reschedule.propose({ kind: 'resolve', blockIds: [99] })).toThrow('已经不在了')
  })

  it('方案 id 是随机的（重启后旧卡片上的 id 不会撞上新方案），改动和来源原样带着', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const a = e.reschedule.propose(CLASS_MEETING, { origin: 'chat' })
    const b = e.reschedule.propose(CLASS_MEETING)
    expect(a.id).not.toBe(b.id)
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(a.origin).toBe('chat')
    expect(a.change).toEqual(CLASS_MEETING)
    // 聊天里确认的活动记 origin = chat
    e.reschedule.confirm(a.id)
    expect(listEvents(e.db)[0].origin).toBe('chat')
  })
})

// —— 12-25 补：对抗组 12-21 验收报告列的三类未覆盖情形 ——

const LECTURE: Change = { kind: 'add_event', event: { title: '讲座', date: THU, start: '20:00', end: '21:00' } }

describe('同时有几条方案', () => {
  it('班会、讲座两条方案都按最初的安排算：确认班会以后，讲座的旧方案过时 → 不写库、带回按现在重算的新方案；确认新方案后两条活动各一条', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const a = propose(e, CLASS_MEETING)
    const b = propose(e, LECTURE)
    const oldCard = proposalLines(b)
    expect(oldCard.after).toEqual(['实验报告 第 2 段 → 19:30–20:00', '实验报告 排进 21:10–21:40'])

    expect(e.reschedule.confirm(a.id).ok).toBe(true)
    const mid = snapshot(e.db)
    const r = e.reschedule.confirm(b.id)
    if (r.ok || r.reason !== 'stale') throw new Error('应该是 stale')
    expect(snapshot(e.db)).toBe(mid)
    expect(listEvents(e.db).map((x) => x.title)).toEqual(['班会'])
    const card = proposalLines(r.proposal)
    expect(card.before).toEqual(['实验报告 第 2 段 20:10–21:10（和「讲座 20:00–21:00」冲突）'])
    expect(card.after).toEqual(['实验报告 第 2 段 → 21:10–22:10'])
    // 旧方案用过一次就没了，不能再拿来确认
    expect(e.reschedule.confirm(b.id)).toEqual({ ok: false, reason: 'expired' })

    expect(e.reschedule.confirm(r.proposal.id).ok).toBe(true)
    expect(listEvents(e.db).map((x) => x.title).sort()).toEqual(['班会', '讲座'])
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 21:10–22:10 实验报告 planned`])
    const s = settled(e, new Date(`${THU}T18:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('同时有两条方案：确认班会后，讲座的旧方案过时、重出', { now: `${THU} 18:00`, oldCard, card, after: lines(e), check: s })
  })

  it('同一个班会出了两次方案（连点两次）：确认一次以后，另一条不会悄悄再加一条班会，带回的新方案提示和已有的班会重叠', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const first = propose(e, CLASS_MEETING)
    const second = propose(e, CLASS_MEETING)
    expect(second.id).not.toBe(first.id)
    expect(e.reschedule.confirm(first.id).ok).toBe(true)

    const mid = snapshot(e.db)
    const r = e.reschedule.confirm(second.id)
    if (r.ok || r.reason !== 'stale') throw new Error('应该是 stale')
    expect(snapshot(e.db)).toBe(mid)
    expect(listEvents(e.db)).toHaveLength(1)
    expect(r.proposal.moves).toEqual([])
    expect(proposalLines(r.proposal).notes).toEqual(['和「班会 19:30–20:00」时间重叠'])
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 20:10–21:10 实验报告 planned`])
  })

  it('放弃其中一条不影响另一条；最多留 20 条，再多就把最早的挤掉，挤掉的确认不了', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const a = propose(e, CLASS_MEETING)
    const b = propose(e, LECTURE)
    expect(e.reschedule.discard(a.id)).toBe(true)
    expect(e.reschedule.confirm(a.id)).toEqual({ ok: false, reason: 'expired' })
    expect(e.reschedule.get(b.id)?.id).toBe(b.id)

    const ids = Array.from({ length: 20 }, (_, i) => propose(e, { kind: 'add_event', event: { title: `活动 ${i + 1}`, date: THU, start: '19:30', end: '20:00' } }).id)
    expect(e.reschedule.get(b.id)).toBeUndefined()
    expect(e.reschedule.confirm(b.id)).toEqual({ ok: false, reason: 'expired' })
    expect(e.reschedule.get(ids[0])?.id).toBe(ids[0])
    expect(e.reschedule.get(ids[19])?.id).toBe(ids[19])
    expect(listEvents(e.db)).toEqual([])
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 19:30–20:30 实验报告 planned`])
  })
})

describe('出方案以后只有缺口变了', () => {
  it('今晚和明天都排满，答疑挤掉报告第 2 段（差 1 小时）；确认前报告改成 150 分钟 → 要挪的段没变、缺口变成 1 小时 30 分钟：旧方案不写库，按新缺口重出', () => {
    const e = env()
    const t = report(e)
    e.at(THU, '18:00')
    // 运动会占掉明天截止前的白天，社团占掉今晚 20:40 以后：报告的两段刚好排下，一点空闲不剩
    for (const event of [
      { title: '运动会', date: FRI, start: '07:00', end: '17:30' },
      { title: '社团', date: THU, start: '20:40', end: '23:00' },
    ]) {
      const p0 = propose(e, { kind: 'add_event', event })
      expect(p0.needsConfirm).toBe(false)
      expect(e.reschedule.confirm(p0.id).ok).toBe(true)
    }
    const beforeLines = lines(e)
    expect(beforeLines).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 19:30–20:30 实验报告 planned`])
    expect(e.todo.today().risks).toEqual([])

    const p = propose(e, { kind: 'add_event', event: { title: '答疑', date: THU, start: '19:30', end: '20:30' } })
    const oldCard = proposalLines(p)
    expect(p.moves).toEqual([])
    expect(p.removed).toEqual([expect.objectContaining({ title: '实验报告', seg: '第 2 段' })])
    expect(p.risks.map((r) => r.shortfall)).toEqual([60])
    expect(oldCard.notes).toEqual(['「实验报告」截止前还差 1 小时排不进去。'])

    // 出方案以后把报告改成 150 分钟：没有空闲可排，库里的段原样，只是正式风险多了 30 分钟
    e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 150, remainingMin: 150, id: t.id })
    expect(lines(e)).toEqual(beforeLines)
    expect(e.todo.today().risks.map((r) => r.shortfall)).toEqual([30])

    const mid = snapshot(e.db)
    const r = e.reschedule.confirm(p.id)
    if (r.ok || r.reason !== 'stale') throw new Error('应该是 stale')
    expect(snapshot(e.db)).toBe(mid)
    expect(listEvents(e.db).map((x) => x.title).sort()).toEqual(['社团', '运动会'])
    expect(e.todo.today().risks.map((x) => x.shortfall)).toEqual([30])
    // 要挪的段和旧方案一样，变的只有缺口
    expect(r.proposal.moves).toEqual([])
    expect(r.proposal.removed).toEqual(p.removed)
    expect(r.proposal.risks.map((x) => x.shortfall)).toEqual([90])
    const card = proposalLines(r.proposal)
    expect(card.after).toEqual(oldCard.after)
    expect(card.notes).toEqual(['「实验报告」截止前还差 1 小时 30 分钟排不进去。'])

    expect(e.reschedule.confirm(r.proposal.id).ok).toBe(true)
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`])
    expect(e.todo.today().risks.map((x) => x.shortfall)).toEqual([90])
    const s = settled(e, new Date(`${THU}T18:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('出方案以后只有缺口变了：旧方案过时，按新缺口重出', { now: `${THU} 18:00`, before: beforeLines, oldCard, card, after: lines(e), check: s })
  })
})

describe('跨午夜', () => {
  it('跨过午夜的活动加不了：报错里说明拆成两条，库不变；拆成「到 24:00」和「明天 00:00 起」两条都能加', () => {
    const e = env()
    report(e)
    e.at(THU, '18:00')
    const before = snapshot(e.db)
    const refused: string[] = []
    for (const [start, end] of [
      ['23:00', '01:00'],
      ['23:00', '00:00'],
      ['23:30', '23:30'],
    ]) {
      expect(() => e.reschedule.propose({ kind: 'add_event', event: { title: '通宵排练', date: THU, start, end } })).toThrow('结束要晚于开始（不能跨过午夜，跨夜的拆成两条）')
      refused.push(`${start}–${end}`)
    }
    expect(snapshot(e.db)).toBe(before)

    for (const event of [
      { title: '通宵排练', date: THU, start: '23:00', end: '24:00' },
      { title: '通宵排练', date: FRI, start: '00:00', end: '01:00' },
    ]) {
      const p = propose(e, { kind: 'add_event', event })
      expect(p.needsConfirm).toBe(false)
      expect(e.reschedule.confirm(p.id).ok).toBe(true)
    }
    const events = listEvents(e.db).map((x) => `${x.date} ${x.start}–${x.end}`)
    expect(events).toEqual([`${THU} 23:00–24:00`, `${FRI} 00:00–01:00`])
    expect(lines(e)).toEqual([`${THU} 16:10–17:10 实验报告 planned`, `${THU} 19:30–20:30 实验报告 planned`])
    const s = settled(e, new Date(`${THU}T18:00:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record('跨午夜的活动：整条加不了，拆成两条可以', { now: `${THU} 18:00`, refused, events, after: lines(e), check: s })
  })

  it.each([
    ['零点的跨天重排还没跑', false],
    ['零点的跨天重排（todo.tick）先跑了', true],
  ])('今晚 23:30 出方案、过了零点 00:10 才确认（%s）：卡片上的「明天」变成当天，挪到的位置没变，照常生效', (_name, tick) => {
    const e = env()
    report(e)
    e.at(THU, '21:00')
    e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25, preferred: 'morning' })
    e.todo.saveTask({ title: '数据结构作业', kind: 'homework', deadline: { date: SAT, time: '12:00' }, estimateMin: 90, splittable: true })
    e.at(THU, '23:30')
    const beforeLines = lines(e)
    const p = propose(e, { kind: 'add_event', event: { title: '社团招新', date: FRI, start: '07:00', end: '10:00' } })
    const oldCard = proposalLines(p)
    expect(oldCard.after).toEqual(['背单词 → 明天 11:10–11:35', '数据结构作业 第 2 段 → 明天 10:10–11:10'])

    e.at(FRI, '00:10')
    if (tick) {
      expect(e.todo.tick()).toBe(true)
      expect(lines(e)).toEqual(beforeLines)
    }
    const r = e.reschedule.confirm(p.id)
    if (!r.ok) throw new Error('应该照常生效')
    const card = proposalLines(r.proposal)
    expect(card.after).toEqual(['背单词 → 11:10–11:35', '数据结构作业 第 2 段 → 10:10–11:10'])
    expect(r.proposal.moves.map((m) => [m.from.blockId, m.to])).toEqual(p.moves.map((m) => [m.from.blockId, m.to]))
    expect(listEvents(e.db).map((x) => x.title)).toEqual(['社团招新'])
    const friday = lines(e).filter((l) => l.startsWith(FRI))
    expect(friday).toEqual([`${FRI} 10:10–11:10 数据结构作业 planned`, `${FRI} 11:10–11:35 背单词 planned`])
    expect(lines(e).filter((l) => l.startsWith(THU))).toEqual(beforeLines.filter((l) => l.startsWith(THU)))
    const s = settled(e, new Date(`${FRI}T00:10:00`))
    expect(s).toEqual({ violations: [], stable: true })
    record(`过了零点才确认（${_name}）`, { proposedAt: `${THU} 23:30`, confirmedAt: `${FRI} 00:10`, before: beforeLines, oldCard, card, after: lines(e), check: s })
  })
})
