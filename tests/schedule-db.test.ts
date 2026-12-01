/**
 * 排程的数据库层（T-P1-01）：004 迁移、默认作息、任务 / 作息 / 设置 / 块 / 减量的读写，replan 写库。
 * 课表走真实的数据库层（2、3 号分支），用开题 4.3 的第 8 周周四。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import { addOverride } from '../app/main/db/overrides'
import {
  ScheduleInputError,
  buildPlanInput,
  deleteRoutine,
  deleteTask,
  getScheduleConfig,
  getTask,
  listBlocks,
  listReductions,
  listRoutine,
  listTasks,
  replan,
  saveRoutine,
  saveTask,
  setReduction,
  setScheduleConfig,
  toNow,
} from '../app/main/db/schedule'
import { saveCourse, setTerm } from '../app/main/db/timetable'
import { DEFAULT_SCHEDULE_CONFIG, checkPlan, planSchedule, spanText, type Block } from '@shared/schedule'

const THU = '2026-10-22'
const FRI = '2026-10-23'
const m = (c: string) => Number(c.slice(0, 2)) * 60 + Number(c.slice(3))

const open: Db[] = []
function fresh(): Db {
  const db = openDb(':memory:')
  open.push(db)
  migrate(db, MIGRATIONS)
  return db
}
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

/** 开题 4.3 的课表 */
function seedTimetable(db: Db) {
  const s = (weekday: number, a: number, b: number, weeksText: string, room: string) => ({ weekday, startPeriod: a, endPeriod: b, weeksText, room })
  setTerm(db, { date: THU, week: 8 })
  saveCourse(db, { name: '高等数学', teacher: '', slots: [s(4, 1, 2, '1-16周', 'A203')] })
  saveCourse(db, { name: '计算机网络', teacher: '', slots: [s(4, 3, 4, '2-16周(双)', 'B305')] })
  saveCourse(db, { name: '大学物理实验', teacher: '', slots: [s(4, 5, 6, '1-8,10-16周', '实验楼402')] })
}

const text = (bs: Block[]) => bs.map((b) => `${b.date} ${spanText([b.startMin, b.endMin])} #${b.taskId} ${b.status}`)

describe('004 迁移', () => {
  it('建了四张表，默认作息是开题 4.3 的四项', () => {
    const db = fresh()
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name)
    expect(tables).toEqual(expect.arrayContaining(['task', 'routine', 'schedule_block', 'daily_reduction']))
    expect(listRoutine(db).map((r) => `${r.start}–${r.end} ${r.name} ${r.bufferAfter ?? '默认'}`)).toEqual([
      '07:00–07:10 起床洗漱 0',
      '07:35–08:00 早饭、去教室 默认',
      '11:40–13:30 午饭午休 默认',
      '17:30–19:20 晚饭和洗漱 默认',
    ])
  })

  it('表上的约束：作业必须有截止、其他类不能有；单段最长 ≥ 最短；块的结束晚于开始', () => {
    const db = fresh()
    const ins = (kind: string, d: string | null, t: string | null, min = 30, max = 60) =>
      db.run(
        `INSERT INTO task (title, kind, deadline_date, deadline_time, estimate_min, remaining_min, splittable, min_seg, max_seg, created_at, updated_at)
         VALUES ('x', ?, ?, ?, 60, 60, 1, ?, ?, 0, 0)`,
        kind, d, t, min, max,
      )
    expect(() => ins('homework', null, null)).toThrow()
    expect(() => ins('daily', THU, '18:00')).toThrow()
    expect(() => ins('homework', THU, null)).toThrow()
    expect(() => ins('flexible', null, null, 60, 30)).toThrow()
    const id = ins('homework', THU, '18:00').lastInsertRowid
    expect(() => db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, created_at) VALUES (?, ?, 600, 600, 0)", id, THU)).toThrow()
    // 删任务，块跟着删
    db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, created_at) VALUES (?, ?, 600, 660, 0)", id, THU)
    db.run('DELETE FROM task WHERE id = ?', id)
    expect(listBlocks(db)).toEqual([])
  })
})

describe('读写', () => {
  it('排程设置：默认值、改一部分、非法的不让存', () => {
    const db = fresh()
    expect(getScheduleConfig(db)).toEqual(DEFAULT_SCHEDULE_CONFIG)
    expect(setScheduleConfig(db, { dayEnd: '24:00', beforeClass: 20 })).toMatchObject({ dayEnd: '24:00', beforeClass: 20, dayStart: '07:00' })
    expect(getScheduleConfig(db).beforeClass).toBe(20)
    expect(() => setScheduleConfig(db, { dayEnd: '06:00' })).toThrow(ScheduleInputError)
    expect(() => setScheduleConfig(db, { defaultMinSeg: 90, defaultMaxSeg: 60 })).toThrow(/最长不能比最短/)
  })

  it('作息项：增、改、删；非法的不让存', () => {
    const db = fresh()
    const run = saveRoutine(db, { name: '跑步', start: '06:30', end: '07:00', weekdays: 0b0010101 })
    expect(run).toMatchObject({ name: '跑步', weekdays: 21, bufferAfter: null })
    expect(saveRoutine(db, { ...run, bufferAfter: 20 }).bufferAfter).toBe(20)
    expect(listRoutine(db)[0].name).toBe('跑步')
    expect(() => saveRoutine(db, { name: '倒着', start: '09:00', end: '08:00' })).toThrow(/结束要晚于开始/)
    expect(deleteRoutine(db, run.id)).toBe(true)
    expect(listRoutine(db)).toHaveLength(4)
  })

  it('任务：默认值（剩余 = 预计、作业可分段、每日必做不分段、单段 30–60）、修改保持剩余、非法的不让存', () => {
    const db = fresh()
    const hw = saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
    expect(hw).toMatchObject({ remainingMin: 120, splittable: true, minSeg: 30, maxSeg: 60, status: 'active', preferred: null })
    const daily = saveTask(db, { title: '背单词', kind: 'daily', estimateMin: 25, preferred: 'morning' })
    expect(daily).toMatchObject({ splittable: false, preferred: 'morning', weekdays: 127, deadline: null })
    // 改名不改剩余
    db.run('UPDATE task SET remaining_min = 60 WHERE id = ?', hw.id)
    expect(saveTask(db, { id: hw.id, title: '实验报告（终稿）', kind: 'homework', deadline: hw.deadline, estimateMin: 120 })).toMatchObject({
      title: '实验报告（终稿）',
      remainingMin: 60,
    })
    expect(() => saveTask(db, { title: '作业', kind: 'homework', estimateMin: 60 })).toThrow(/截止/)
    expect(() => saveTask(db, { title: '习惯', kind: 'daily', estimateMin: 20, deadline: { date: FRI, time: '18:00' } })).toThrow(/只有课程作业/)
    expect(() => saveTask(db, { title: ' ', kind: 'flexible', estimateMin: 20 })).toThrow(/名称/)
    expect(() => saveTask(db, { title: 'x', kind: 'flexible', estimateMin: 20, minSeg: 50, maxSeg: 40 })).toThrow(/最长不能比最短/)
    expect(listTasks(db).map((t) => t.title)).toEqual(['实验报告（终稿）', '背单词'])
    expect(deleteTask(db, daily.id)).toBe(true)
    expect(getTask(db, daily.id)).toBeUndefined()
  })

  it('减量：只有每日必做能减；同一天再写是覆盖', () => {
    const db = fresh()
    const daily = saveTask(db, { title: '背单词', kind: 'daily', estimateMin: 25 })
    const hw = saveTask(db, { title: '报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 60 })
    setReduction(db, { taskId: daily.id, date: THU, minutes: 15 })
    setReduction(db, { taskId: daily.id, date: THU, minutes: 10 })
    expect(listReductions(db)).toEqual([{ taskId: daily.id, date: THU, minutes: 10 }])
    expect(() => setReduction(db, { taskId: hw.id, date: THU, minutes: 10 })).toThrow(/每日必做/)
  })

  it('toNow：本地时刻 → 日期 + 当天第几分钟', () => {
    expect(toNow(new Date(2026, 9, 22, 15, 58, 30))).toEqual({ date: THU, minute: 958 })
  })
})

describe('replan 写库', () => {
  it('开题 4.5：早上排背单词，15:58 加报告重排；早上那块保留，报告两段写进库', () => {
    const db = fresh()
    seedTimetable(db)
    const vocab = saveTask(db, { title: '背单词', kind: 'daily', estimateMin: 25 })
    const r1 = replan(db, { date: THU, minute: m('06:50') }, 1)
    expect(r1.horizon).toEqual([THU])
    expect(text(listBlocks(db))).toEqual([`${THU} 07:10–07:35 #${vocab.id} planned`])
    // 早上那块勾掉
    db.run("UPDATE schedule_block SET status = 'done'")

    const report = saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
    const r2 = replan(db, { date: THU, minute: m('15:58') }, 2)
    expect(text(listBlocks(db, { from: THU, to: THU }))).toEqual([
      `${THU} 07:10–07:35 #${vocab.id} done`,
      `${THU} 16:10–17:10 #${report.id} planned`,
      `${THU} 19:30–20:30 #${report.id} planned`,
    ])
    // 返回的新块带上了库里的 id
    expect(r2.blocks.filter((b) => !b.kept).every((b) => typeof b.id === 'number')).toBe(true)
    // 明天的背单词也排了（排程范围到报告截止那天）
    expect(listBlocks(db, { from: FRI }).map((b) => b.taskId)).toEqual([vocab.id])
    expect(r2.risks).toEqual([])
  })

  it('同一时刻重排两次，库里的块不变（不会越排越多）', () => {
    const db = fresh()
    seedTimetable(db)
    saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
    saveTask(db, { title: '考研复习', kind: 'flexible', estimateMin: 90 })
    replan(db, { date: THU, minute: m('07:00') })
    const once = text(listBlocks(db))
    replan(db, { date: THU, minute: m('07:00') })
    expect(text(listBlocks(db))).toEqual(once)
  })

  it('已开始、已勾选的块不动；将来没勾的重排；过去的日子不碰', () => {
    const db = fresh()
    seedTimetable(db)
    const report = saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
    const ins = (date: string, s: string, e: string, status: string) =>
      db.run('INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, ?, ?, ?, 0)', report.id, date, m(s), m(e), status)
    ins('2026-10-21', '20:00', '20:30', 'planned') // 昨天没勾（等待反馈）
    ins(THU, '16:10', '17:10', 'planned') // 进行中
    ins(THU, '21:00', '22:00', 'planned') // 将来没勾：重排
    replan(db, { date: THU, minute: m('16:30') })
    expect(text(listBlocks(db))).toEqual([
      `2026-10-21 20:00–20:30 #${report.id} planned`,
      `${THU} 16:10–17:10 #${report.id} planned`,
      `${THU} 19:30–20:00 #${report.id} planned`, // 120 − 昨天 30 − 进行中 60 = 30
    ])
  })

  it('调课以后重排：停掉物理实验，报告挪到下午', () => {
    const db = fresh()
    seedTimetable(db)
    const report = saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
    replan(db, { date: THU, minute: m('07:00') })
    const lab = db.get<{ id: number }>("SELECT s.id FROM course_slot s JOIN course c ON c.id = s.course_id WHERE c.name = '大学物理实验'")!.id
    addOverride(db, { action: 'cancel', date: THU, slotId: lab })
    const r = replan(db, { date: THU, minute: m('07:00') })
    expect(text(listBlocks(db, { from: THU, to: THU }))).toEqual([
      `${THU} 13:40–14:40 #${report.id} planned`,
      `${THU} 15:00–16:00 #${report.id} planned`,
    ])
    // 库里拼出来的输入再排一遍，过校验器
    const input = buildPlanInput(db, { date: THU, minute: m('07:00') })
    expect(checkPlan(input, planSchedule(input)).violations).toEqual([])
    expect(r.free[0].slots.map(spanText)).toEqual(['07:10–07:35', '13:40–17:30', '19:30–23:00'])
  })

  it('截止风险从 replan 返回', () => {
    const db = fresh()
    seedTimetable(db)
    const big = saveTask(db, { title: '大作业', kind: 'homework', deadline: { date: THU, time: '23:00' }, estimateMin: 400 })
    const r = replan(db, { date: THU, minute: m('07:00') })
    expect(r.risks).toHaveLength(1)
    expect(r.risks[0]).toMatchObject({ taskId: big.id, remaining: 400, freeBeforeDeadline: 315 })
    expect(r.risks[0].shortfall).toBeGreaterThan(0)
  })

  it('非法的当前时刻不让排', () => {
    const db = fresh()
    expect(() => replan(db, { date: '2026-13-01', minute: 0 })).toThrow(ScheduleInputError)
    expect(() => replan(db, { date: THU, minute: 1440 })).toThrow(ScheduleInputError)
  })
})
