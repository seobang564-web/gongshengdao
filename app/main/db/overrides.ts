/**
 * 调课覆盖记录的读写（3 号分支）。表结构在 migrations/003_course_override.sql；
 * 叠加规则在 app/shared/timetable/day.ts，录入检查和描述在 app/shared/timetable/override.ts。
 *
 * 给后面的分支用：
 *   - 14 号聊天工具 report_course_change：先 previewOverride 出待确认卡片（不写库），用户确认后 addOverride(..., { origin: 'chat' })；
 *     撤销用 removeOverride，返回被删的那条，可以复述「已撤销：……」。
 *     找「明天的高数」是哪节课：getDay(db, 明天, { withOverrides: false }).courses 里按课程名找 slotId。
 *   - 6 号调课冲突：previewOverride(...).clashes，或对某天 findClashes(getDay(db, 日期).courses)。
 *
 * 这个文件不引用 electron，测试里直接用内存库测。
 */
import {
  planOverride,
  overrideItems,
  type CourseOverride,
  type DateStr,
  type OverrideInput,
  type OverrideItem,
  type OverrideOrigin,
  type OverridePlan,
  type TimetableSource,
} from '@shared/timetable'
import type { Db } from './db'
import { TimetableInputError, getOverride, getOverrides, getPeriods, getWeek1Monday, listCourses } from './timetable'

export { getOverride, getOverrides } from './timetable'

/** 课表 + 全部调课：叠加、检查要的全部输入 */
export function loadSource(db: Db): Required<TimetableSource> {
  return {
    week1Monday: getWeek1Monday(db),
    courses: listCourses(db),
    periods: getPeriods(db),
    overrides: getOverrides(db),
  }
}

/**
 * 调课列表（带课程名、一句话描述、失效原因）。
 * 给了 from / to 就只要涉及这段日期的（原来那天或调到那天落在 [from, to] 里）。
 */
export function listOverrides(db: Db, range: { from?: DateStr; to?: DateStr } = {}): OverrideItem[] {
  const inRange = (d: DateStr | null) =>
    d !== null && (range.from === undefined || d >= range.from) && (range.to === undefined || d <= range.to)
  return overrideItems(loadSource(db)).filter((o) => inRange(o.date) || inRange(o.newDate))
}

/** 检查一条调课并给出前后对比、撞课警告，不写库 */
export function previewOverride(db: Db, input: OverrideInput, opts: { replace?: boolean } = {}): OverridePlan {
  return planOverride(input, loadSource(db), opts)
}

/**
 * 加一条调课。检查不过就抛 TimetableInputError（errors 是逐个输入框的错误）。
 * replace：这节课这天已经有调课时换成这条（同一个事务里删旧加新）；不带就报错。
 * 返回存好的记录和这次的检查结果（含撞课警告）。
 */
export function addOverride(
  db: Db,
  input: OverrideInput,
  opts: { replace?: boolean; origin?: OverrideOrigin; now?: number } = {},
): { override: CourseOverride; plan: OverridePlan } {
  return db.transaction(() => {
    const plan = previewOverride(db, input, opts)
    if (plan.errors.length || !plan.draft) {
      throw new TimetableInputError(plan.errors.map((e) => e.message).join('；'), plan.errors)
    }
    const d = plan.draft
    if (plan.replaces) db.run('DELETE FROM course_override WHERE id = ?', plan.replaces.id)
    const id = db.run(
      `INSERT INTO course_override
         (action, date, slot_id, course_id, new_date, new_start, new_end, new_room, note, origin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.action,
      d.date,
      d.slotId,
      d.courseId,
      d.newDate,
      d.newStart,
      d.newEnd,
      d.newRoom,
      d.note,
      opts.origin ?? 'manual',
      opts.now ?? Date.now(),
    ).lastInsertRowid
    return { override: getOverride(db, id)!, plan }
  })
}

/** 撤销一条调课（删掉这条记录）。返回被删的那条；已经不在了返回 null */
export function removeOverride(db: Db, id: number): CourseOverride | null {
  if (!Number.isInteger(id) || id <= 0) throw new TimetableInputError('调课记录的 id 不对')
  return db.transaction(() => {
    const old = getOverride(db, id)
    if (!old) return null
    db.run('DELETE FROM course_override WHERE id = ?', id)
    return old
  })
}
