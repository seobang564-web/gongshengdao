/**
 * 课表的数据库层（T-P2-07）：002 迁移、约束、课程读写（时段 id 保持不变）、学期与节次、按天查课。
 * 按天查课用开题报告 4.3 的例子：第 8 周周四（双周）有高等数学 1-2 节、计算机网络 3-4 节、大学物理实验 5-6 节。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import {
  TimetableInputError,
  deleteCourse,
  getDay,
  getPeriodRule,
  getPeriods,
  getTimetable,
  getWeek1Monday,
  listCourses,
  saveCourse,
  setPeriods,
  setTerm,
} from '../app/main/db/timetable'
import { DEFAULT_PERIOD_RULE, derivePeriods, type CourseInput, type DayCourse } from '@shared/timetable'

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

/** 开题 4.3 的那一周：周四三门课，外加几门不该出现在第 8 周周四的 */
function seedExample(db: Db) {
  setTerm(db, { date: '2026-10-22', week: 8 })
  saveCourse(db, { name: '高等数学', teacher: '王老师', slots: [slot(4, 1, 2, '1-16周', 'A203'), slot(1, 3, 4, '1-16周', 'A203')] })
  saveCourse(db, { name: '计算机网络', teacher: '李老师', slots: [slot(4, 3, 4, '2-16周(双)', 'B305')] })
  saveCourse(db, { name: '大学物理实验', teacher: '', slots: [slot(4, 5, 6, '1-8,10-16周', '实验楼402')] })
  saveCourse(db, { name: '线性代数', teacher: '', slots: [slot(4, 7, 8, '1-15周(单)', 'C101')] }) // 单周，第 8 周不上
  saveCourse(db, { name: '形势与政策', teacher: '', slots: [slot(4, 9, 10, '第3周', 'D501')] }) // 只第 3 周
  saveCourse(db, { name: '体育', teacher: '', slots: [slot(3, 1, 2, '1-16周', '操场')] }) // 周三
}

describe('002 迁移', () => {
  it('建了四张表，默认节次是开题 3.5 的 10 节', () => {
    const db = fresh()
    const tables = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`).map((r) => r.name)
    expect(tables).toEqual(expect.arrayContaining(['term', 'period_config', 'course', 'course_slot']))
    expect(getPeriods(db)).toEqual(derivePeriods(DEFAULT_PERIOD_RULE))
    expect(getPeriodRule(db)).toEqual(DEFAULT_PERIOD_RULE)
    expect(getWeek1Monday(db)).toBeNull()
  })

  it('约束挡住坏数据', () => {
    const db = fresh()
    const cid = db.run(`INSERT INTO course (name, teacher, created_at, updated_at) VALUES ('课', '', 0, 0)`).lastInsertRowid
    const ins = (weekday: number, s: number, e: number, weeks: number) =>
      db.run(
        `INSERT INTO course_slot (course_id, weekday, start_period, end_period, weeks, weeks_text) VALUES (?, ?, ?, ?, ?, '')`,
        cid,
        weekday,
        s,
        e,
        weeks,
      )
    expect(() => ins(0, 1, 2, 1)).toThrow() // 星期 0
    expect(() => ins(8, 1, 2, 1)).toThrow() // 星期 8
    expect(() => ins(1, 3, 2, 1)).toThrow() // 结束早于开始
    expect(() => ins(1, 1, 15, 1)).toThrow() // 超过 14 节
    expect(() => ins(1, 1, 2, 0)).toThrow() // 一周都没有
    expect(() => ins(1, 1, 2, 1 << 20)).toThrow() // 超过 20 周
    expect(() => db.run(`INSERT INTO course (name, teacher, created_at, updated_at) VALUES ('  ', '', 0, 0)`)).toThrow()
    expect(() => db.run(`INSERT INTO term (id, week1_monday, updated_at) VALUES (2, '2026-08-31', 0)`)).toThrow()
    expect(() => db.run(`INSERT INTO period_config VALUES (11, '21:00', '20:00')`)).toThrow()
    expect(ins(1, 1, 2, 1).changes).toBe(1)
  })
})

describe('学期', () => {
  it('「2026-10-22 是第 8 周」→ 第 1 周周一 2026-08-31；再设一次就覆盖', () => {
    const db = fresh()
    expect(setTerm(db, { date: '2026-10-22', week: 8 })).toBe('2026-08-31')
    expect(getWeek1Monday(db)).toBe('2026-08-31')
    expect(setTerm(db, { date: '2026-10-22', week: 9 })).toBe('2026-08-24')
    expect(db.get<{ n: number }>('SELECT count(*) AS n FROM term')?.n).toBe(1)
  })

  it('不合法的输入不写库', () => {
    const db = fresh()
    expect(() => setTerm(db, { date: '2026-10-32', week: 8 })).toThrow(TimetableInputError)
    expect(() => setTerm(db, { date: '2026-10-22', week: 0 })).toThrow(TimetableInputError)
    expect(getWeek1Monday(db)).toBeNull()
  })
})

describe('节次', () => {
  const school11 = { ...DEFAULT_PERIOD_RULE, count: 11, firstStart: '08:30', shortBreak: 10, longBreak: 20 }

  it('存 11 节，读回来一样，设置也记住了', () => {
    const db = fresh()
    const rows = derivePeriods(school11)
    expect(setPeriods(db, { rule: school11, rows })).toEqual(rows)
    expect(getPeriods(db)).toHaveLength(11)
    expect(getPeriodRule(db)).toEqual(school11)
  })

  it('手改过的行照样能存', () => {
    const db = fresh()
    const rows = derivePeriods(DEFAULT_PERIOD_RULE).map((r) => (r.period === 3 ? { ...r, start: '10:05', end: '10:50' } : r))
    setPeriods(db, { rule: DEFAULT_PERIOD_RULE, rows })
    expect(getPeriods(db)[2]).toEqual({ period: 3, start: '10:05', end: '10:50' })
  })

  it('行数和节数对不上、行有重叠：不让存，原来的不动', () => {
    const db = fresh()
    const before = getPeriods(db)
    expect(() => setPeriods(db, { rule: school11, rows: derivePeriods(DEFAULT_PERIOD_RULE) })).toThrow(TimetableInputError)
    const bad = derivePeriods(DEFAULT_PERIOD_RULE).map((r) => (r.period === 2 ? { ...r, start: '08:30' } : r))
    expect(() => setPeriods(db, { rule: DEFAULT_PERIOD_RULE, rows: bad })).toThrow(TimetableInputError)
    expect(getPeriods(db)).toEqual(before)
  })

  it('还有课排在第 11 节时，不能把节数减到 10', () => {
    const db = fresh()
    setPeriods(db, { rule: school11, rows: derivePeriods(school11) })
    saveCourse(db, { name: '晚课', teacher: '', slots: [slot(2, 10, 11, '1-16周')] })
    expect(() => setPeriods(db, { rule: DEFAULT_PERIOD_RULE, rows: derivePeriods(DEFAULT_PERIOD_RULE) })).toThrow(/第 11 节/)
    expect(getPeriods(db)).toHaveLength(11)
  })
})

describe('课程读写', () => {
  it('新建一门课，周次存成位图，原写法也留着', () => {
    const db = fresh()
    const c = saveCourse(db, { name: ' 高等数学 ', teacher: '王老师', slots: [slot(4, 1, 2, '1-15周（单）', 'A203')] })
    expect(c.name).toBe('高等数学')
    expect(c.slots).toHaveLength(1)
    expect(c.slots[0]).toMatchObject({ weekday: 4, startPeriod: 1, endPeriod: 2, weeks: 0b101010101010101, weeksText: '1-15周（单）' })
  })

  it('修改时带 id 的时段原地改（id 不变），没列出来的删掉，新的加上', () => {
    const db = fresh()
    const c = saveCourse(db, { name: '高数', teacher: '', slots: [slot(1, 1, 2, '1-16周'), slot(3, 1, 2, '1-16周')] })
    const [keep, drop] = c.slots
    const edited = saveCourse(db, {
      id: c.id,
      name: '高等数学',
      teacher: '王老师',
      slots: [{ ...slot(1, 3, 4, '1-8周', 'A101'), id: keep.id }, slot(5, 1, 2, '双周')],
    })
    expect(edited.name).toBe('高等数学')
    expect(edited.slots.map((s) => s.id)).toContain(keep.id)
    expect(edited.slots.map((s) => s.id)).not.toContain(drop.id)
    expect(edited.slots.find((s) => s.id === keep.id)).toMatchObject({ startPeriod: 3, endPeriod: 4, room: 'A101' })
    expect(edited.slots).toHaveLength(2)
  })

  it('录入有错：整门课都不存（事务）', () => {
    const db = fresh()
    const bad: CourseInput = { name: '课', teacher: '', slots: [slot(1, 1, 2, '1-16周'), slot(2, 1, 2, '16-1周')] }
    expect(() => saveCourse(db, bad)).toThrow(TimetableInputError)
    expect(listCourses(db)).toEqual([])
  })

  it('各种不合法的录入都被拒，并指出是哪个格子', () => {
    const db = fresh()
    const cases: [CourseInput, string][] = [
      [{ name: '', teacher: '', slots: [slot(1, 1, 2, '1-16周')] }, 'name'],
      [{ name: '课', teacher: '', slots: [] }, 'slots'],
      [{ name: '课', teacher: '', slots: [slot(0, 1, 2, '1-16周')] }, 'slots.0.weekday'],
      [{ name: '课', teacher: '', slots: [slot(1, 2, 1, '1-16周')] }, 'slots.0.period'],
      [{ name: '课', teacher: '', slots: [slot(1, 10, 11, '1-16周')] }, 'slots.0.period'], // 默认只有 10 节
      [{ name: '课', teacher: '', slots: [slot(1, 1, 2, '')] }, 'slots.0.weeksText'],
      [{ name: '课', teacher: '', slots: [slot(1, 1, 2, '1-16周'), slot(1, 2, 3, '1-8周')] }, 'slots.1.period'], // 自己撞自己
    ]
    for (const [input, where] of cases) {
      try {
        saveCourse(db, input)
        expect.unreachable(`应当拒绝：${JSON.stringify(input)}`)
      } catch (e) {
        expect(e).toBeInstanceOf(TimetableInputError)
        expect((e as TimetableInputError).errors.map((x) => x.where)).toContain(where)
      }
    }
  })

  it('改别的课的时段、改不存在的课：拒绝', () => {
    const db = fresh()
    const a = saveCourse(db, { name: 'A', teacher: '', slots: [slot(1, 1, 2, '1-16周')] })
    const b = saveCourse(db, { name: 'B', teacher: '', slots: [slot(2, 1, 2, '1-16周')] })
    expect(() =>
      saveCourse(db, { id: a.id, name: 'A', teacher: '', slots: [{ ...slot(1, 1, 2, '1-16周'), id: b.slots[0].id }] }),
    ).toThrow(TimetableInputError)
    expect(() => saveCourse(db, { id: 999, name: 'X', teacher: '', slots: [slot(1, 1, 2, '1-16周')] })).toThrow(TimetableInputError)
    expect(listCourses(db).find((c) => c.id === b.id)?.slots[0].weekday).toBe(2)
  })

  it('删课时它的时段一起删', () => {
    const db = fresh()
    const c = saveCourse(db, { name: '课', teacher: '', slots: [slot(1, 1, 2, '1-16周'), slot(2, 1, 2, '1-16周')] })
    expect(deleteCourse(db, c.id)).toBe(true)
    expect(deleteCourse(db, c.id)).toBe(false)
    expect(db.get<{ n: number }>('SELECT count(*) AS n FROM course_slot')?.n).toBe(0)
  })
})

describe('按天查课', () => {
  const brief = (list: DayCourse[]) => list.map((c) => `${c.start}-${c.end} ${c.name} ${c.room}`)

  it('开题 4.3：第 8 周周四（双周）= 高等数学 1-2 节、计算机网络 3-4 节、大学物理实验 5-6 节', () => {
    const db = fresh()
    seedExample(db)
    const day = getDay(db, '2026-10-22')
    expect(day.status).toBe('in_term')
    expect(day.week).toMatchObject({ week: 8, parity: 'even', weekday: 4 })
    expect(brief(day.courses)).toEqual([
      '08:00-09:35 高等数学 A203',
      '10:00-11:35 计算机网络 B305',
      '14:00-15:35 大学物理实验 实验楼402',
    ])
    expect(day.courses[0]).toMatchObject({ startPeriod: 1, endPeriod: 2, startMin: 480, endMin: 575, source: 'timetable' })
  })

  it('第 9 周周四（单周）：物理实验停一周，网络不上，线性代数上', () => {
    const db = fresh()
    seedExample(db)
    expect(brief(getDay(db, '2026-10-29').courses)).toEqual(['08:00-09:35 高等数学 A203', '16:00-17:35 线性代数 C101'])
  })

  it('第 3 周周四：只上一周的形势与政策出现', () => {
    const db = fresh()
    seedExample(db)
    expect(getDay(db, '2026-09-17').courses.map((c) => c.name)).toContain('形势与政策')
  })

  it('换成用户学校的作息，钟点跟着变', () => {
    const db = fresh()
    seedExample(db)
    const rule = { ...DEFAULT_PERIOD_RULE, count: 11, firstStart: '08:30', shortBreak: 10, longBreak: 20 }
    setPeriods(db, { rule, rows: derivePeriods(rule) })
    expect(brief(getDay(db, '2026-10-22').courses)).toEqual([
      '08:30-10:10 高等数学 A203',
      '10:30-12:10 计算机网络 B305',
      '14:00-15:40 大学物理实验 实验楼402',
    ])
  })

  it('没设学期、学期前、学期后', () => {
    const db = fresh()
    expect(getDay(db, '2026-10-22')).toMatchObject({ status: 'no_term', week: null, courses: [] })
    seedExample(db)
    expect(getDay(db, '2026-08-27')).toMatchObject({ status: 'before_term', courses: [] })
    expect(getDay(db, '2027-01-21')).toMatchObject({ status: 'after_term', courses: [] })
  })

  it('调课的口子：applyOverrides 拿到按课表算的课，返回值就是结果（再排一次序）', () => {
    const db = fresh()
    seedExample(db)
    const day = getDay(db, '2026-10-22', (_date, base) => [
      ...base.filter((c) => c.name !== '高等数学'),
      { ...base[0], slotId: -1, name: '补课', start: '07:00', end: '07:45', startMin: 420, endMin: 465, source: 'override' },
    ])
    expect(day.courses.map((c) => c.name)).toEqual(['补课', '计算机网络', '大学物理实验'])
  })

  it('日期不对：报错', () => {
    expect(() => getDay(fresh(), '2026-10-32')).toThrow(TimetableInputError)
  })

  it('确定性：同样的库查两次结果一样（SPEC-0-2）', () => {
    const db = fresh()
    seedExample(db)
    expect(getDay(db, '2026-10-22')).toEqual(getDay(db, '2026-10-22'))
    expect(getTimetable(db)).toEqual(getTimetable(db))
  })
})
