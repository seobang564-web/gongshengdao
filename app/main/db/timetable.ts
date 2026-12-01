/**
 * 课表的读写：学期、节次、课程和上课时段，以及「某一天有哪些课」。
 * 表结构在 migrations/002_timetable.sql；换算逻辑在 app/shared/timetable/。
 *
 * 所有写入在这里再检查一遍（页面那头也查过，但主进程不信任传进来的数据）。
 * 这个文件不引用 electron，测试里直接用内存库测。
 */
import {
  DEFAULT_PERIOD_RULE,
  coursesOnDate,
  isDateStr,
  parseWeeks,
  validateCourseInput,
  validatePeriods,
  validateRule,
  week1MondayFrom,
  type ApplyOverrides,
  type Course,
  type CourseInput,
  type DateStr,
  type DayInfo,
  type PeriodRule,
  type PeriodTime,
  type PeriodsInput,
  type Slot,
  type TermInput,
  type TimetableData,
} from '@shared/timetable'
import type { Db } from './db'
import { getSetting, setSetting } from './settings'

/** 节次设置存在 settings 表里的名字（只是为了设置页回显；查时间看 period_config） */
export const PERIOD_RULE_KEY = 'timetable.periodRule'

/** 录入不合法：message 是给人看的，errors 是逐个输入框的错误 */
export class TimetableInputError extends Error {
  constructor(
    message: string,
    readonly errors: { where: string; message: string }[] = [],
  ) {
    super(message)
    this.name = 'TimetableInputError'
  }
}

// —— 学期 ——

export function getWeek1Monday(db: Db): DateStr | null {
  return db.get<{ week1_monday: string }>('SELECT week1_monday FROM term WHERE id = 1')?.week1_monday ?? null
}

/** 「date 那天是第 week 周」→ 存第 1 周周一，返回它 */
export function setTerm(db: Db, input: TermInput, now = Date.now()): DateStr {
  if (!isDateStr(input?.date)) throw new TimetableInputError('日期不对')
  let monday: DateStr
  try {
    monday = week1MondayFrom(input.date, input.week)
  } catch (e) {
    throw new TimetableInputError(e instanceof Error ? e.message : String(e))
  }
  db.run(
    `INSERT INTO term (id, week1_monday, updated_at) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET week1_monday = excluded.week1_monday, updated_at = excluded.updated_at`,
    monday,
    now,
  )
  return monday
}

// —— 节次 ——

export function getPeriods(db: Db): PeriodTime[] {
  return db.all<PeriodTime>('SELECT period, start_time AS start, end_time AS "end" FROM period_config ORDER BY period')
}

export function getPeriodRule(db: Db): PeriodRule {
  const saved = getSetting<PeriodRule>(db, PERIOD_RULE_KEY)
  return saved && validateRule(saved).length === 0 ? saved : { ...DEFAULT_PERIOD_RULE }
}

/** 存节次。节数变少时，如果还有课用到被去掉的节次，就不让存（先改那些课） */
export function setPeriods(db: Db, input: PeriodsInput): PeriodTime[] {
  const ruleErrors = validateRule(input?.rule)
  if (ruleErrors.length) throw new TimetableInputError(ruleErrors.join('；'))
  const rows = Array.isArray(input.rows) ? input.rows.map((r) => ({ period: r.period, start: r.start, end: r.end })) : []
  const rowErrors = validatePeriods(rows)
  if (rowErrors.length) throw new TimetableInputError(rowErrors.join('；'))
  if (rows.length !== input.rule.count) throw new TimetableInputError('节次的行数和「一天几节」对不上')

  const used = db.get<{ n: number; name: string }>(
    `SELECT s.end_period AS n, c.name FROM course_slot s JOIN course c ON c.id = s.course_id
     WHERE s.end_period > ? ORDER BY s.end_period DESC LIMIT 1`,
    rows.length,
  )
  if (used) {
    throw new TimetableInputError(`「${used.name}」排在第 ${used.n} 节，节数不能少于 ${used.n}；先改那门课再减节数`)
  }

  db.transaction(() => {
    db.run('DELETE FROM period_config')
    for (const r of rows) {
      db.run('INSERT INTO period_config (period, start_time, end_time) VALUES (?, ?, ?)', r.period, r.start, r.end)
    }
    setSetting(db, PERIOD_RULE_KEY, input.rule)
  })
  return getPeriods(db)
}

// —— 课程 ——

interface SlotRow {
  id: number
  course_id: number
  weekday: number
  start_period: number
  end_period: number
  weeks: number
  weeks_text: string
  room: string
}

function toSlot(r: SlotRow): Slot {
  return {
    id: r.id,
    courseId: r.course_id,
    weekday: r.weekday,
    startPeriod: r.start_period,
    endPeriod: r.end_period,
    weeks: r.weeks,
    weeksText: r.weeks_text,
    room: r.room,
  }
}

export function listCourses(db: Db): Course[] {
  const courses = db.all<{ id: number; name: string; teacher: string }>(
    'SELECT id, name, teacher FROM course ORDER BY id',
  )
  const slots = db.all<SlotRow>('SELECT * FROM course_slot ORDER BY weekday, start_period, id')
  const byCourse = new Map<number, Slot[]>()
  for (const s of slots) {
    const list = byCourse.get(s.course_id) ?? []
    list.push(toSlot(s))
    byCourse.set(s.course_id, list)
  }
  return courses.map((c) => ({ ...c, slots: byCourse.get(c.id) ?? [] }))
}

export function getCourse(db: Db, id: number): Course | undefined {
  return listCourses(db).find((c) => c.id === id)
}

/**
 * 新建或修改一门课（连同它的全部时段，一个事务）。
 * 修改时：带 id 的时段原地更新（id 不变），不带 id 的新加，原来有、这次没列出来的删掉。
 */
export function saveCourse(db: Db, input: CourseInput, now = Date.now()): Course {
  const periodCount = getPeriods(db).length
  const errors = validateCourseInput(input, periodCount)
  if (errors.length) throw new TimetableInputError(errors.map((e) => e.message).join('；'), errors)

  const id = db.transaction(() => {
    let courseId: number
    if (input.id === undefined) {
      courseId = db.run(
        'INSERT INTO course (name, teacher, created_at, updated_at) VALUES (?, ?, ?, ?)',
        input.name.trim(),
        input.teacher.trim(),
        now,
        now,
      ).lastInsertRowid
    } else {
      courseId = input.id
      const r = db.run(
        'UPDATE course SET name = ?, teacher = ?, updated_at = ? WHERE id = ?',
        input.name.trim(),
        input.teacher.trim(),
        now,
        courseId,
      )
      if (r.changes === 0) throw new TimetableInputError('要改的课程不存在（可能已经删了）')
    }

    const existing = new Set(
      db.all<{ id: number }>('SELECT id FROM course_slot WHERE course_id = ?', courseId).map((r) => r.id),
    )
    const kept = new Set<number>()
    for (const slot of input.slots) {
      const weeks = parseWeeks(slot.weeksText)
      if (!weeks.ok) throw new TimetableInputError(weeks.error) // validateCourseInput 已查过，这里只为类型收窄
      const values = [slot.weekday, slot.startPeriod, slot.endPeriod, weeks.bits, slot.weeksText.trim(), slot.room.trim()]
      if (slot.id !== undefined) {
        if (!existing.has(slot.id)) throw new TimetableInputError('要改的上课时间不属于这门课')
        db.run(
          `UPDATE course_slot SET weekday = ?, start_period = ?, end_period = ?, weeks = ?, weeks_text = ?, room = ?
           WHERE id = ?`,
          ...values,
          slot.id,
        )
        kept.add(slot.id)
      } else {
        db.run(
          `INSERT INTO course_slot (course_id, weekday, start_period, end_period, weeks, weeks_text, room)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          courseId,
          ...values,
        )
      }
    }
    for (const old of existing) if (!kept.has(old)) db.run('DELETE FROM course_slot WHERE id = ?', old)
    return courseId
  })
  return getCourse(db, id)!
}

/** 删掉一门课（它的时段跟着删）；返回删没删掉 */
export function deleteCourse(db: Db, id: number): boolean {
  if (!Number.isInteger(id) || id <= 0) throw new TimetableInputError('课程 id 不对')
  return db.run('DELETE FROM course WHERE id = ?', id).changes > 0
}

// —— 汇总 ——

export function getTimetable(db: Db): TimetableData {
  return {
    week1Monday: getWeek1Monday(db),
    periods: getPeriods(db),
    rule: getPeriodRule(db),
    courses: listCourses(db),
  }
}

/** 某一天的课。applyOverrides 是调课的口子（3 号分支） */
export function getDay(db: Db, date: DateStr, applyOverrides?: ApplyOverrides): DayInfo {
  if (!isDateStr(date)) throw new TimetableInputError('日期不对')
  return coursesOnDate(
    date,
    { week1Monday: getWeek1Monday(db), courses: listCourses(db), periods: getPeriods(db) },
    applyOverrides,
  )
}
