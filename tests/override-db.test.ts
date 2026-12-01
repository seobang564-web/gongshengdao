/**
 * 调课的数据库层（3 号分支）：003 迁移和约束、加 / 列 / 撤销、录入错误不写库、替换、级联删除、
 * 减节数被拦、预览不写库、课表改了以后记录失效。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import {
  addOverride,
  getOverrides,
  listOverrides,
  previewOverride,
  removeOverride,
} from '../app/main/db/overrides'
import { TimetableInputError, getDay, getTimetable, listCourses, saveCourse, setPeriods, setTerm } from '../app/main/db/timetable'
import { DEFAULT_PERIOD_RULE, derivePeriods } from '@shared/timetable'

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

const slot = (weekday: number, start: number, end: number, weeksText: string, room = '') => ({
  weekday,
  startPeriod: start,
  endPeriod: end,
  weeksText,
  room,
})

const THU = '2026-10-22'
const SAT = '2026-10-24'

/** 开题 4.3：第 8 周周四高数 1-2、计网 3-4、物理实验 5-6；线代单周 */
function seed(db: Db) {
  setTerm(db, { date: THU, week: 8 })
  const math = saveCourse(db, { name: '高等数学', teacher: '王老师', slots: [slot(4, 1, 2, '1-16周', 'A203'), slot(1, 3, 4, '1-16周', 'A203')] })
  const net = saveCourse(db, { name: '计算机网络', teacher: '李老师', slots: [slot(4, 3, 4, '2-16周(双)', 'B305')] })
  const lab = saveCourse(db, { name: '大学物理实验', teacher: '', slots: [slot(4, 5, 6, '1-8,10-16周', '实验楼402')] })
  const linear = saveCourse(db, { name: '线性代数', teacher: '', slots: [slot(4, 7, 8, '1-15周(单)', 'C101')] })
  return { math, net, lab, linear, mathThu: math.slots.find((s) => s.weekday === 4)!.id, netThu: net.slots[0].id, labThu: lab.slots[0].id }
}

const count = (db: Db) => db.get<{ n: number }>('SELECT count(*) AS n FROM course_override')!.n

describe('003 迁移', () => {
  it('建了 course_override 表，版本号是 3', () => {
    const db = fresh()
    expect(db.version()).toBe(MIGRATIONS.length)
    expect(MIGRATIONS.map((m) => m.name)).toContain('003_course_override')
    expect(db.get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'course_override'`)).toBeTruthy()
  })

  it('约束挡住每种动作的坏数据，一节课一天只能一条', () => {
    const db = fresh()
    const { mathThu, math } = seed(db)
    const ins = (cols: string, ...vals: (string | number | null)[]) =>
      db.run(
        `INSERT INTO course_override (${cols}, course_id, created_at) VALUES (${vals.map(() => '?').join(', ')}, ?, 0)`,
        ...vals,
        math.id,
      )
    expect(() => ins('action, date, slot_id', 'swap', THU, mathThu)).toThrow() // 没有这种动作
    expect(() => ins('action, date, slot_id', 'cancel', '2026/10/22', mathThu)).toThrow() // 日期格式
    expect(() => ins('action, date', 'cancel', THU)).toThrow() // 停课要 slot
    expect(() => ins('action, date, slot_id, new_start, new_end', 'cancel', THU, mathThu, 1, 2)).toThrow() // 停课不该有节次
    expect(() => ins('action, date, slot_id, new_start, new_end', 'move', THU, mathThu, 3, 4)).toThrow() // 改时间要 new_date
    expect(() => ins('action, date, slot_id, new_date, new_start, new_end', 'move', THU, mathThu, SAT, 4, 3)).toThrow() // 结束早于开始
    expect(() => ins('action, date, slot_id, new_date, new_start, new_end', 'move', THU, mathThu, SAT, 1, 15)).toThrow() // 超过 14 节
    expect(() => ins('action, date, slot_id', 'room', THU, mathThu)).toThrow() // 改教室要 new_room
    expect(() => ins('action, date, slot_id, new_room', 'room', THU, mathThu, '  ')).toThrow() // 教室是空白
    expect(() => ins('action, date, slot_id, new_start, new_end', 'makeup', SAT, mathThu, 1, 2)).toThrow() // 补课不该有 slot
    expect(() => ins('action, date', 'makeup', SAT)).toThrow() // 补课要节次
    expect(() => ins('action, date, slot_id, origin', 'cancel', THU, 99999, 'manual')).toThrow() // 外键
    expect(() => ins('action, date, slot_id, origin', 'cancel', THU, mathThu, 'robot')).toThrow() // 来源
    expect(ins('action, date, slot_id', 'cancel', THU, mathThu).changes).toBe(1)
    expect(() => ins('action, date, slot_id, new_room', 'room', THU, mathThu, 'B201')).toThrow() // 同一节同一天第二条
    expect(ins('action, date, slot_id', 'cancel', '2026-10-29', mathThu).changes).toBe(1) // 别的周可以
    expect(ins('action, date, new_start, new_end', 'makeup', SAT, 1, 2).changes).toBe(1)
    expect(ins('action, date, new_start, new_end', 'makeup', SAT, 1, 2).changes).toBe(1) // 补课不受「一天一条」限制
  })
})

describe('加、列、撤销', () => {
  it('四种动作都能存，读回来字段对；撤销返回被删的那条，再撤销是 null', () => {
    const db = fresh()
    const { mathThu, netThu, labThu, linear } = seed(db)
    const a = addOverride(db, { action: 'cancel', date: THU, slotId: labThu, note: '老师出差' }, { now: 1000 }).override
    const b = addOverride(db, { action: 'move', date: THU, slotId: mathThu, newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'B201' }).override
    const c = addOverride(db, { action: 'room', date: THU, slotId: netThu, newRoom: ' C305 ' }, { origin: 'chat' }).override
    const d = addOverride(db, { action: 'makeup', date: THU, courseId: linear.id, newStart: 7, newEnd: 8 }).override
    expect(a).toMatchObject({ action: 'cancel', slotId: labThu, newRoom: null, note: '老师出差', origin: 'manual', createdAt: 1000 })
    expect(b).toMatchObject({ action: 'move', newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'B201' })
    expect(c).toMatchObject({ action: 'room', newRoom: 'C305', origin: 'chat' })
    expect(d).toMatchObject({ action: 'makeup', slotId: null, courseId: linear.id, newRoom: null })
    expect(getOverrides(db).map((o) => o.id)).toEqual([a.id, b.id, c.id, d.id])
    expect(getTimetable(db).overrides).toEqual(getOverrides(db))

    expect(removeOverride(db, c.id)).toEqual(c)
    expect(removeOverride(db, c.id)).toBeNull()
    expect(() => removeOverride(db, 0)).toThrow(TimetableInputError)
    expect(count(db)).toBe(3)
  })

  it('录入不对：抛 TimetableInputError（带逐项错误），不写库', () => {
    const db = fresh()
    const { netThu } = seed(db)
    try {
      addOverride(db, { action: 'room', date: THU, slotId: netThu, newRoom: 'B305' })
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(TimetableInputError)
      expect((e as TimetableInputError).errors).toEqual([{ where: 'newRoom', message: '和原来的教室一样' }])
    }
    expect(() => addOverride(db, { action: 'cancel', date: '2026-10-29', slotId: netThu })).toThrow(/没有这节/)
    expect(count(db)).toBe(0)
  })

  it('同一节同一天第二条：不带 replace 报错，带了就在一个事务里替换', () => {
    const db = fresh()
    const { netThu } = seed(db)
    const first = addOverride(db, { action: 'room', date: THU, slotId: netThu, newRoom: 'C305' }).override
    expect(() => addOverride(db, { action: 'cancel', date: THU, slotId: netThu })).toThrow(/已经有一条调课/)
    const { override, plan } = addOverride(db, { action: 'cancel', date: THU, slotId: netThu }, { replace: true })
    expect(plan.replaces).toEqual(first)
    expect(getOverrides(db)).toEqual([override])
  })

  it('撞课不拦，结果里带警告', () => {
    const db = fresh()
    const { linear } = seed(db)
    const { plan } = addOverride(db, { action: 'makeup', date: THU, courseId: linear.id, newStart: 3, newEnd: 4 })
    expect(plan.clashes.map((c) => [c.a.name, c.b.name])).toEqual([['计算机网络', '线性代数']])
    expect(count(db)).toBe(1)
  })

  it('预览不写库', () => {
    const db = fresh()
    const { labThu } = seed(db)
    const plan = previewOverride(db, { action: 'cancel', date: THU, slotId: labThu })
    expect(plan.errors).toEqual([])
    expect(plan.days[0].after.removed.map((c) => c.name)).toEqual(['大学物理实验'])
    expect(count(db)).toBe(0)
  })

  it('listOverrides 按日期范围筛：原来那天或调到那天落在范围里都算', () => {
    const db = fresh()
    const { mathThu, labThu } = seed(db)
    addOverride(db, { action: 'move', date: THU, slotId: mathThu, newDate: '2026-11-07', newStart: 1, newEnd: 2 })
    addOverride(db, { action: 'cancel', date: THU, slotId: labThu })
    expect(listOverrides(db).map((o) => o.summary)).toEqual([
      '高等数学 · 10/22 周四 1-2节 → 11/7 周六 1-2节',
      '大学物理实验 · 10/22 周四 5-6节 停课',
    ])
    expect(listOverrides(db, { from: '2026-11-01' }).map((o) => o.action)).toEqual(['move'])
    expect(listOverrides(db, { from: '2026-10-23', to: '2026-10-31' })).toEqual([])
  })
})

describe('和课表的联动', () => {
  it('getDay 默认叠加调课；withOverrides: false 是原课表', () => {
    const db = fresh()
    const { labThu } = seed(db)
    addOverride(db, { action: 'cancel', date: THU, slotId: labThu })
    expect(getDay(db, THU).courses.map((c) => c.name)).toEqual(['高等数学', '计算机网络'])
    expect(getDay(db, THU, { withOverrides: false }).courses.map((c) => c.name)).toEqual(['高等数学', '计算机网络', '大学物理实验'])
  })

  it('删课、或编辑时去掉那个上课时间：它的调课记录跟着删', () => {
    const db = fresh()
    const { math, mathThu, linear, labThu, lab } = seed(db)
    addOverride(db, { action: 'cancel', date: THU, slotId: mathThu })
    addOverride(db, { action: 'makeup', date: SAT, courseId: linear.id, newStart: 1, newEnd: 2 })
    addOverride(db, { action: 'cancel', date: THU, slotId: labThu })
    // 高数只留周一那节
    saveCourse(db, { id: math.id, name: math.name, teacher: math.teacher, slots: math.slots.filter((s) => s.weekday === 1) })
    expect(getOverrides(db).map((o) => o.courseId)).toEqual([linear.id, lab.id])
    // 物理实验改个教室（时段 id 不变），调课还在
    saveCourse(db, { id: lab.id, name: lab.name, teacher: '', slots: [{ ...lab.slots[0], room: '实验楼403' }] })
    expect(getOverrides(db)).toHaveLength(2)
    // 删掉线代
    db.run('DELETE FROM course WHERE id = ?', linear.id)
    expect(getOverrides(db).map((o) => o.courseId)).toEqual([lab.id])
  })

  it('还有调课用到第 11 节时，不能把节数减到 10', () => {
    const db = fresh()
    const { linear } = seed(db)
    const rule11 = { ...DEFAULT_PERIOD_RULE, count: 11 }
    setPeriods(db, { rule: rule11, rows: derivePeriods(rule11) })
    const { override } = addOverride(db, { action: 'makeup', date: SAT, courseId: linear.id, newStart: 10, newEnd: 11 })
    expect(() => setPeriods(db, { rule: DEFAULT_PERIOD_RULE, rows: derivePeriods(DEFAULT_PERIOD_RULE) })).toThrow(/调课用到第 11 节/)
    removeOverride(db, override.id)
    expect(setPeriods(db, { rule: DEFAULT_PERIOD_RULE, rows: derivePeriods(DEFAULT_PERIOD_RULE) })).toHaveLength(10)
  })

  it('改了周次以后原来那天没这节课了：记录还在、标失效、不叠加', () => {
    const db = fresh()
    const { lab, labThu } = seed(db)
    addOverride(db, { action: 'cancel', date: THU, slotId: labThu })
    // 物理实验改成第 9 周以后才上
    saveCourse(db, { id: lab.id, name: lab.name, teacher: '', slots: [{ ...lab.slots[0], weeksText: '9-16周' }] })
    const [item] = listOverrides(db)
    expect(item.problem).toMatch(/这天没有这节课/)
    expect(getDay(db, THU).removed).toEqual([])
    // 改了学期，日期对应的周变了，同样失效
    saveCourse(db, { id: lab.id, name: lab.name, teacher: '', slots: [{ ...lab.slots[0], weeksText: '1-16周' }] })
    expect(listOverrides(db)[0].problem).toBeNull()
    setTerm(db, { date: THU, week: 20 }) // 这天变成第 20 周：物理实验 1-16 周不上
    expect(listOverrides(db)[0].problem).toMatch(/这天没有这节课/)
    expect(listCourses(db).find((c) => c.id === lab.id)?.slots[0].id).toBe(labThu)
  })
})
