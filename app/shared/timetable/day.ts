/**
 * 查某一天的课：课表 + 周次位图 → 当天的课，按节次排好，带上钟点（开题报告 3.5、3.6）。
 *
 * 调课（停课、改时间、改教室、补课）是 3 号分支的事，这里留了口子：
 *   coursesOnDate(..., applyOverrides) 先算出「按课表应该上的课」，再交给 applyOverrides 改。
 *   3 号分支实现这个函数（按 slotId 找到要改的那节，补课就新加一项、source 写 'override'），这里不用动。
 *
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */
import type { Course } from './course'
import { slotTime, toMinutes, type Clock, type PeriodTime } from './periods'
import { teachingWeek, type DateStr, type TeachingWeek } from './term'
import { hasWeek } from './weeks'

/** 当天的一节课 */
export interface DayCourse {
  /** 来自哪条上课时段；补课这种课表里没有的，由 3 号分支定 */
  slotId: number
  courseId: number
  name: string
  teacher: string
  room: string
  startPeriod: number
  endPeriod: number
  start: Clock
  end: Clock
  /** 当天第几分钟开始 / 结束（排程直接用） */
  startMin: number
  endMin: number
  /** timetable：按课表；override：被调课记录改过或新加的 */
  source: 'timetable' | 'override'
}

/**
 * 这一天在学期里的位置
 *   no_term       还没设学期（不知道今天第几周），查不了
 *   before_term   第 1 周之前
 *   after_term    第 20 周之后
 *   in_term       学期里
 */
export type DayStatus = 'no_term' | 'before_term' | 'after_term' | 'in_term'

export interface DayInfo {
  date: DateStr
  status: DayStatus
  /** 没设学期时是 null */
  week: TeachingWeek | null
  courses: DayCourse[]
}

export interface TimetableSource {
  /** 第 1 周周一；没设是 null */
  week1Monday: DateStr | null
  courses: Course[]
  periods: PeriodTime[]
}

/** 调课的口子（3 号分支实现）：拿到按课表算出的当天课程，返回改过之后的 */
export type ApplyOverrides = (date: DateStr, base: DayCourse[]) => DayCourse[]

/** 排序：先按开始时间，再按节次、课程名、时段 id，保证同样的输入同样的顺序 */
export function compareDayCourse(a: DayCourse, b: DayCourse): number {
  return (
    a.startMin - b.startMin ||
    a.startPeriod - b.startPeriod ||
    a.name.localeCompare(b.name, 'zh-CN') ||
    a.slotId - b.slotId
  )
}

export function coursesOnDate(date: DateStr, src: TimetableSource, applyOverrides?: ApplyOverrides): DayInfo {
  if (src.week1Monday === null) return { date, status: 'no_term', week: null, courses: [] }
  const week = teachingWeek(date, src.week1Monday)
  const status: DayStatus = week.week < 1 ? 'before_term' : week.inTerm ? 'in_term' : 'after_term'

  const base: DayCourse[] = []
  if (week.inTerm) {
    for (const course of src.courses) {
      for (const slot of course.slots) {
        if (slot.weekday !== week.weekday || !hasWeek(slot.weeks, week.week)) continue
        const { start, end } = slotTime(src.periods, slot.startPeriod, slot.endPeriod)
        base.push({
          slotId: slot.id,
          courseId: course.id,
          name: course.name,
          teacher: course.teacher,
          room: slot.room,
          startPeriod: slot.startPeriod,
          endPeriod: slot.endPeriod,
          start,
          end,
          startMin: toMinutes(start),
          endMin: toMinutes(end),
          source: 'timetable',
        })
      }
    }
  }
  const courses = (applyOverrides ? applyOverrides(date, base) : base).slice().sort(compareDayCourse)
  return { date, status, week, courses }
}
