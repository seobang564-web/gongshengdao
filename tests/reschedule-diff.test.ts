/**
 * 重排确认的纯逻辑和库层（6 号分支）：块怎么对上（没动 / 挪动 / 放不下 / 新增 / 拆段）、冲突判断、needsConfirm、
 * 卡片文案、钉住的块在排程和校验器里算保留、db.peek 一定回滚、迁移 006 的约束、临时活动的录入检查。
 */
import { describe, expect, it } from 'vitest'
import { blocksToPin, diffProposal, proposalLines, sameOutcome, slotText, type ProposalBody } from '@shared/reschedule'
import {
  DEFAULT_SCHEDULE_CONFIG,
  checkPlan,
  findConflicts,
  isKept,
  planSchedule,
  validateEventInput,
  type Block,
  type PlanInput,
  type PlanResult,
  type PlannedBlock,
  type Task,
} from '@shared/schedule'
import { MIGRATIONS, migrate, openDb } from '../app/main/db'
import { addEvent, listBlocks, listEvents, removeEvent, saveTask, setPinned } from '../app/main/db/schedule'

const D = '2026-10-22'
const D2 = '2026-10-23'
const now = { date: D, minute: 18 * 60 }

const task = (id: number, title: string, kind: Task['kind'] = 'homework'): Task => ({
  id,
  title,
  kind,
  deadline: kind === 'homework' ? { date: D2, time: '18:00' } : null,
  estimateMin: 120,
  remainingMin: 120,
  splittable: true,
  minSeg: 30,
  maxSeg: 60,
  preferred: null,
  weekdays: 127,
  status: 'active',
})
const blk = (id: number | null, taskId: number, date: string, s: number, e: number, extra: Partial<Block> = {}): Block => ({
  id,
  taskId,
  date,
  startMin: s,
  endMin: e,
  status: 'planned',
  ...extra,
})
const input = (blocks: Block[], extra: PlanInput['days'][number]['extra'] = []): PlanInput => ({
  now,
  config: { ...DEFAULT_SCHEDULE_CONFIG },
  routine: [],
  tasks: [task(1, '实验报告'), task(2, '背单词', 'daily')],
  blocks,
  reductions: [],
  days: [
    { date: D, courses: [], extra },
    { date: D2, courses: [] },
  ],
})
const result = (blocks: PlannedBlock[], more: Partial<PlanResult> = {}): PlanResult => ({
  horizon: [D, D2],
  blocks,
  free: [],
  unplaced: [],
  risks: [],
  suggestions: [],
  ...more,
})
const fresh = (taskId: number, date: string, s: number, e: number): PlannedBlock => ({ ...blk(null, taskId, date, s, e), kept: false })

function diff(before: Block[], after: PlannedBlock[], opts: { extra?: PlanInput['days'][number]['extra']; baseline?: Partial<PlanResult>; res?: Partial<PlanResult> } = {}) {
  const b = input(before)
  const a = input(before, opts.extra ?? [])
  return diffProposal({
    kind: 'add_event',
    now,
    cause: { label: '新增活动', text: '班会 19:30–20:00' },
    warnings: [],
    tasks: b.tasks,
    before: b,
    after: a,
    baseline: result([], opts.baseline),
    result: result(after, opts.res),
  })
}

describe('diffProposal：块怎么对上', () => {
  it('位置没变的算没动；变了的按时间先后配对成挪动；needsConfirm 跟着有没有挪动走', () => {
    const before = [blk(1, 1, D, 16 * 60 + 10, 17 * 60 + 10, { status: 'done' }), blk(2, 1, D, 19 * 60 + 30, 20 * 60 + 30)]
    const p = diff(before, [fresh(1, D, 20 * 60 + 10, 21 * 60 + 10)], { extra: [{ startMin: 19 * 60 + 30, endMin: 20 * 60, name: '班会' }] })
    expect(p.moves).toEqual([
      { taskId: 1, title: '实验报告', kind: 'homework', seg: '第 2 段', from: { date: D, startMin: 1170, endMin: 1230, blockId: 2 }, to: { date: D, startMin: 1210, endMin: 1270 } },
    ])
    expect(p.conflicts.map((c) => [c.from.blockId, c.with])).toEqual([[2, '班会 19:30–20:00']])
    expect(p.needsConfirm).toBe(true)
    const same = diff(before, [fresh(1, D, 19 * 60 + 30, 20 * 60 + 30)])
    expect([same.moves, same.added, same.removed, same.needsConfirm]).toEqual([[], [], [], false])
  })

  it('一段拆成两段：一段算挪动，多出来的算新增；少了的算放不下', () => {
    const before = [blk(5, 1, D, 19 * 60 + 30, 20 * 60 + 30)]
    const split = diff(before, [fresh(1, D, 20 * 60 + 10, 20 * 60 + 40), fresh(1, D, 21 * 60, 21 * 60 + 30)])
    expect(split.moves.map((m) => m.to.startMin)).toEqual([20 * 60 + 10])
    expect(split.added.map((m) => m.to.startMin)).toEqual([21 * 60])
    const gone = diff(before, [])
    expect(gone.removed.map((m) => [m.from.blockId, m.seg])).toEqual([[5, '']])
    expect(blocksToPin(gone)).toEqual([5])
  })

  it('每日必做按天配对：今天的不会和明天的配成「挪到明天」', () => {
    const before = [blk(7, 2, D, 19 * 60, 19 * 60 + 25)]
    const p = diff(before, [fresh(2, D2, 7 * 60 + 10, 7 * 60 + 35)])
    expect(p.moves).toEqual([])
    expect(p.removed.map((m) => m.from.blockId)).toEqual([7])
    expect(p.added.map((m) => m.to.date)).toEqual([D2])
  })

  it('已经开始的、已勾选的、钉住的不参与重排；钉住的块在 isKept 里算保留', () => {
    expect(isKept(blk(1, 1, D, 21 * 60, 22 * 60, { pinned: true }), now)).toBe(true)
    expect(isKept(blk(1, 1, D, 21 * 60, 22 * 60), now)).toBe(false)
    const before = [blk(3, 1, D, 21 * 60, 22 * 60, { pinned: true })]
    const p = diff(before, [])
    expect(p.removed).toEqual([])
  })

  it('只列新出现的放不下和变大的风险', () => {
    const risk = (shortfall: number) => ({ taskId: 1, deadline: { date: D2, time: '18:00' }, remaining: 120, planned: 120 - shortfall, shortfall, freeBeforeDeadline: 0, gap: 0, overdue: false })
    const unchanged = diff([], [], { baseline: { risks: [risk(30)] }, res: { risks: [risk(30)] } })
    expect(unchanged.risks).toEqual([])
    const worse = diff([], [], { baseline: { risks: [risk(30)] }, res: { risks: [risk(60)] } })
    expect(worse.risks.map((r) => [r.title, r.shortfall])).toEqual([['实验报告', 60]])
    expect(worse.needsConfirm).toBe(true)
  })
})

describe('sameOutcome / 卡片文案', () => {
  const base = (): ProposalBody => ({
    kind: 'add_event',
    now,
    cause: { label: '新增活动', text: '班会' },
    moves: [],
    added: [],
    removed: [],
    conflicts: [],
    stuck: [],
    unplaced: [],
    risks: [],
    warnings: [],
    needsConfirm: false,
  })

  it('挪到的位置不同就不算同一个结果', () => {
    const m = { taskId: 1, title: 'a', kind: 'homework' as const, seg: '', from: { date: D, startMin: 0, endMin: 30, blockId: 1 }, to: { date: D, startMin: 60, endMin: 90 } }
    expect(sameOutcome({ ...base(), moves: [m] }, { ...base(), moves: [{ ...m }] })).toBe(true)
    expect(sameOutcome({ ...base(), moves: [m] }, { ...base(), moves: [{ ...m, to: { date: D, startMin: 70, endMin: 100 } }] })).toBe(false)
  })

  it('什么都不用挪、减到 0、重新安排挪不动时的说法；跨天写「明天」', () => {
    expect(proposalLines(base())).toEqual({ before: ['没有要挪的安排'], beforeClash: [false], cause: { label: '新增活动', text: '班会' }, after: ['不用调整'], notes: [] })
    const r = proposalLines({ ...base(), kind: 'reduce_daily', reduce: { taskId: 2, title: '背单词', date: D, from: 25, to: 0 } })
    expect([r.before, r.after]).toEqual([['背单词 今天 25 分钟'], ['背单词 今天先不做']])
    expect(proposalLines({ ...base(), kind: 'resolve' }).after).toEqual(['没有能挪过去的空档，只能留在原处'])
    expect(slotText({ date: D2, startMin: 600, endMin: 660 }, D)).toBe('明天 10:00–11:00')
    expect(slotText({ date: D, startMin: 600, endMin: 660 }, D)).toBe('10:00–11:00')
  })
})

describe('findConflicts', () => {
  it('和活动重叠的标出来（只碰到缓冲也算，写成「班会后缓冲」）；等待反馈、已勾选的不算', () => {
    const blocks = [
      blk(1, 1, D, 19 * 60 + 30, 20 * 60 + 30),
      blk(2, 1, D, 20 * 60 + 5, 20 * 60 + 40),
      blk(3, 1, D, 21 * 60, 22 * 60),
      blk(4, 1, D, 19 * 60 + 40, 19 * 60 + 50, { status: 'done' }),
    ]
    const x = input(blocks, [{ startMin: 19 * 60 + 30, endMin: 20 * 60, name: '班会' }])
    expect(findConflicts(x).map((c) => [c.blockId, c.with])).toEqual([
      [1, '班会 19:30–20:00'],
      [2, '班会后缓冲'],
    ])
    // 现在 20:45：块 1、2 都过了结束时间（等待反馈），不再标红
    expect(findConflicts({ ...x, now: { date: D, minute: 20 * 60 + 45 } })).toEqual([])
  })
})

describe('钉住的块：排程和校验器都当成保留', () => {
  it('钉住的块和活动重叠也原样保留，校验器 0 违反；没钉住的会被挪走', () => {
    const t = { ...task(1, '实验报告'), remainingMin: 60 }
    const make = (pinned: boolean): PlanInput => ({
      ...input([blk(9, 1, D, 19 * 60 + 30, 20 * 60 + 30, { pinned })], [{ startMin: 19 * 60 + 30, endMin: 20 * 60, name: '班会' }]),
      tasks: [t],
    })
    const kept = planSchedule(make(true))
    expect(kept.blocks.map((b) => [b.id, b.startMin, b.kept])).toEqual([[9, 19 * 60 + 30, true]])
    expect(checkPlan(make(true), kept).violations).toEqual([])
    const moved = planSchedule(make(false))
    expect(moved.blocks.map((b) => [b.startMin, b.kept])).toEqual([[18 * 60, false]]) // 这里没有作息，18:00 就空着
  })
})

describe('库层', () => {
  function mem() {
    const db = openDb(':memory:')
    migrate(db, MIGRATIONS)
    return db
  }

  it('db.peek：里面写的东西出来就没了，抛错也回滚；嵌在事务里也只回滚自己那一段', () => {
    const db = mem()
    const r = db.peek(() => {
      addEvent(db, { title: '班会', date: D, start: '19:30', end: '20:00' })
      return listEvents(db).length
    })
    expect(r).toBe(1)
    expect(listEvents(db)).toEqual([])
    expect(() =>
      db.peek(() => {
        addEvent(db, { title: '班会', date: D, start: '19:30', end: '20:00' })
        throw new Error('试算出错')
      }),
    ).toThrow('试算出错')
    expect(listEvents(db)).toEqual([])
    db.transaction(() => {
      addEvent(db, { title: '留下', date: D, start: '08:00', end: '09:00' })
      db.peek(() => addEvent(db, { title: '试算', date: D, start: '10:00', end: '11:00' }))
      // peek 里可以调 transaction（并进保存点）
      db.peek(() => db.transaction(() => addEvent(db, { title: '试算 2', date: D, start: '12:00', end: '13:00' })))
    })
    expect(listEvents(db).map((x) => x.title)).toEqual(['留下'])
    db.close()
  })

  it('迁移 006：event 表约束（结束晚于开始、可以写 24:00）、schedule_block.pinned 默认 0；setPinned / removeEvent', () => {
    const db = mem()
    expect(() => db.run("INSERT INTO event (title, date, start_time, end_time, created_at) VALUES ('x', ?, '20:00', '19:00', 0)", D)).toThrow()
    expect(() => db.run("INSERT INTO event (title, date, start_time, end_time, created_at) VALUES ('  ', ?, '19:00', '20:00', 0)", D)).toThrow()
    const late = addEvent(db, { title: '跨年晚会彩排', date: D, start: '22:00', end: '24:00' }, { origin: 'chat', now: 5 })
    expect(late).toMatchObject({ title: '跨年晚会彩排', end: '24:00', origin: 'chat', createdAt: 5 })
    const t = saveTask(db, { title: '作业', kind: 'flexible', estimateMin: 30 })
    db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, 600, 630, 'planned', 0)", t.id, D)
    expect(listBlocks(db)[0].pinned).toBe(false)
    expect(setPinned(db, [listBlocks(db)[0].id!], true)).toBe(1)
    expect(listBlocks(db)[0].pinned).toBe(true)
    expect(() => db.run('UPDATE schedule_block SET pinned = 2')).toThrow()
    expect(removeEvent(db, late.id)?.title).toBe('跨年晚会彩排')
    expect(removeEvent(db, late.id)).toBeNull()
    db.close()
  })

  it('临时活动的录入检查', () => {
    expect(validateEventInput({ title: '班会', date: D, start: '19:30', end: '20:00' })).toEqual([])
    expect(validateEventInput({ title: '', date: D, start: '19:30', end: '20:00' })).toEqual(['活动名称不能为空'])
    expect(validateEventInput({ title: '班会', date: '10-22', start: '19:30', end: '20:00' })).toEqual(['日期不对'])
    expect(validateEventInput({ title: '班会', date: D, start: '7:30', end: '20:00' })).toEqual(['开始、结束要写成 HH:MM'])
    expect(validateEventInput({ title: '通宵', date: D, start: '23:00', end: '01:00' })).toEqual(['结束要晚于开始（不能跨过午夜，跨夜的拆成两条）'])
    expect(validateEventInput({ title: '一'.repeat(41), date: D, start: '19:30', end: '20:00' })).toEqual(['活动名称最多 40 个字'])
  })
})
