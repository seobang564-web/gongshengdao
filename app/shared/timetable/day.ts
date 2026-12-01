/**
 * 查某一天的课：课表 + 周次位图 → 当天按课表该上的课，再依次叠加当天的调课记录（开题报告 3.5、3.6）。
 *
 * 叠加规则（3 号分支）：按记录 id 从小到大
 *   停课 cancel   这节课从 courses 挪进 removed（override.action = 'cancel'）
 *   改时间 move   原来那天：挪进 removed，override.to 写调到哪；调到的那天：加一项，override.from 写原来的时间
 *   改教室 room   换成新教室，override.from 写原来的教室
 *   补课 makeup   加一项，slotId 是 null
 * 失效的记录（原课表那天已经没有这节课、日期不在学期里……，见 overrideProblem）不叠加。
 * 撤销一条调课就是删掉这条记录，重新算一遍自然恢复原样，原课表从来不动。
 *
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */
import type { Course, Slot } from './course'
import type { CourseOverride, OverrideAction } from './override'
import { slotTime, toMinutes, type Clock, type PeriodTime } from './periods'
import { teachingWeek, type DateStr, type TeachingWeek } from './term'
import { hasWeek } from './weeks'

/** 一节课在哪天、第几节、几点、哪个教室 */
export interface LessonPlace {
  date: DateStr
  startPeriod: number
  endPeriod: number
  start: Clock
  end: Clock
  room: string
}

/** 这节课被哪条调课记录动过 */
export interface OverrideMark {
  /** course_override.id */
  id: number
  action: OverrideAction
  /** 调之前：改时间调来的那一项是原来的日期和时间，改教室是原来的教室；其他是 null */
  from: LessonPlace | null
  /** 调到哪：只有改时间在原来那天留下的那一项（在 removed 里）有 */
  to: LessonPlace | null
}

/** 当天的一节课 */
export interface DayCourse {
  /** 来自哪条上课时段；补课课表里没有，是 null */
  slotId: number | null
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
  /** 动过它的调课记录；没调过是 null */
  override: OverrideMark | null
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
  /** 这天实际要上的课（调课以后的），按开始时间排好；排程、冲突检测只看它 */
  courses: DayCourse[]
  /** 按课表这天本来有、被停课或调走的课（界面划掉显示用），时间和教室是原来的 */
  removed: DayCourse[]
}

export interface TimetableSource {
  /** 第 1 周周一；没设是 null */
  week1Monday: DateStr | null
  courses: Course[]
  periods: PeriodTime[]
  /** 调课记录；不给就是只看原课表 */
  overrides?: CourseOverride[]
}

/** 排序：先按开始时间，再按节次、课程名、时段 id、调课记录 id，保证同样的输入同样的顺序 */
export function compareDayCourse(a: DayCourse, b: DayCourse): number {
  return (
    a.startMin - b.startMin ||
    a.startPeriod - b.startPeriod ||
    a.name.localeCompare(b.name, 'zh-CN') ||
    (a.slotId ?? 0) - (b.slotId ?? 0) ||
    (a.override?.id ?? 0) - (b.override?.id ?? 0)
  )
}

/** 按课表，这个上课时段在 date 那天上不上（学期里、星期对、周次位图里有这周） */
export function slotOccursOn(slot: Slot, date: DateStr, week1Monday: DateStr | null): boolean {
  if (week1Monday === null) return false
  const w = teachingWeek(date, week1Monday)
  return w.inTerm && w.weekday === slot.weekday && hasWeek(slot.weeks, w.week)
}

function inTerm(date: DateStr, week1Monday: DateStr | null): boolean {
  return week1Monday !== null && teachingWeek(date, week1Monday).inTerm
}

function findSlot(src: TimetableSource, slotId: number | null): { course: Course; slot: Slot } | null {
  if (slotId === null) return null
  for (const course of src.courses) {
    const slot = course.slots.find((s) => s.id === slotId)
    if (slot) return { course, slot }
  }
  return null
}

/**
 * 一条调课记录现在能不能用；能用返回 null，不能用返回原因（列表里标「已失效」时显示）。
 * 记录加进去的时候是对的，后来改了课表（周次、节数）或学期才可能失效。
 */
export function overrideProblem(o: CourseOverride, src: TimetableSource): string | null {
  if (src.week1Monday === null) return '还没设学期，不知道这天是第几周'
  const periodsOk = (a: number | null, b: number | null) =>
    a !== null && b !== null && a >= 1 && b >= a && b <= src.periods.length
  if (o.action === 'makeup') {
    if (!src.courses.some((c) => c.id === o.courseId)) return '这门课已经删了'
    if (!inTerm(o.date, src.week1Monday)) return '补课的日期不在学期里（第 1–20 周）'
    if (!periodsOk(o.newStart, o.newEnd)) return `节次超出了现在一天的 ${src.periods.length} 节`
    return null
  }
  const found = findSlot(src, o.slotId)
  if (!found) return '这个上课时间已经删了'
  if (!slotOccursOn(found.slot, o.date, src.week1Monday)) return '按现在的课表，这天没有这节课了（可能改过周次或学期）'
  if (o.action === 'move') {
    if (o.newDate === null || !inTerm(o.newDate, src.week1Monday)) return '调到的日期不在学期里（第 1–20 周）'
    if (!periodsOk(o.newStart, o.newEnd)) return `节次超出了现在一天的 ${src.periods.length} 节`
  }
  return null
}

function lesson(
  course: Course,
  slotId: number | null,
  startPeriod: number,
  endPeriod: number,
  room: string,
  periods: PeriodTime[],
): DayCourse {
  const { start, end } = slotTime(periods, startPeriod, endPeriod)
  return {
    slotId,
    courseId: course.id,
    name: course.name,
    teacher: course.teacher,
    room,
    startPeriod,
    endPeriod,
    start,
    end,
    startMin: toMinutes(start),
    endMin: toMinutes(end),
    source: 'timetable',
    override: null,
  }
}

function placeOf(c: DayCourse, date: DateStr): LessonPlace {
  return { date, startPeriod: c.startPeriod, endPeriod: c.endPeriod, start: c.start, end: c.end, room: c.room }
}

/** 按课表（不看调课）这天该上的课，没排序 */
function timetableLessons(date: DateStr, src: TimetableSource): DayCourse[] {
  const list: DayCourse[] = []
  for (const course of src.courses) {
    for (const slot of course.slots) {
      if (!slotOccursOn(slot, date, src.week1Monday)) continue
      list.push(lesson(course, slot.id, slot.startPeriod, slot.endPeriod, slot.room, src.periods))
    }
  }
  return list
}

/** 在按课表算出的 base 上叠加这天的调课记录 */
function applyOverrides(date: DateStr, base: DayCourse[], src: TimetableSource): { courses: DayCourse[]; removed: DayCourse[] } {
  const courses = base.slice()
  const removed: DayCourse[] = []
  const records = (src.overrides ?? [])
    .filter((o) => o.date === date || o.newDate === date)
    .sort((a, b) => a.id - b.id)

  for (const o of records) {
    if (overrideProblem(o, src) !== null) continue

    if (o.action === 'makeup') {
      const course = src.courses.find((c) => c.id === o.courseId)!
      const added = lesson(course, null, o.newStart!, o.newEnd!, o.newRoom ?? '', src.periods)
      courses.push({ ...added, source: 'override', override: { id: o.id, action: 'makeup', from: null, to: null } })
      continue
    }

    const { course, slot } = findSlot(src, o.slotId)!
    // 原来那天：找到按课表的那一项（同一时段可能还有一项是从别的周调来的，它已经带着 override，不算）
    if (o.date === date) {
      const i = courses.findIndex((c) => c.slotId === o.slotId && c.override === null)
      if (i === -1) continue // overrideProblem 已经保证在，这里只是保险
      const original = courses[i]
      if (o.action === 'room') {
        courses[i] = {
          ...original,
          room: o.newRoom!,
          source: 'override',
          override: { id: o.id, action: 'room', from: placeOf(original, date), to: null },
        }
        continue
      }
      courses.splice(i, 1)
      let to: LessonPlace | null = null
      if (o.action === 'move') {
        const moved = lesson(course, slot.id, o.newStart!, o.newEnd!, o.newRoom ?? slot.room, src.periods)
        to = placeOf(moved, o.newDate!)
      }
      removed.push({ ...original, override: { id: o.id, action: o.action, from: null, to } })
    }
    // 调到的那天（可以和原来是同一天）：加一项
    if (o.action === 'move' && o.newDate === date) {
      const from = lesson(course, slot.id, slot.startPeriod, slot.endPeriod, slot.room, src.periods)
      const moved = lesson(course, slot.id, o.newStart!, o.newEnd!, o.newRoom ?? slot.room, src.periods)
      courses.push({ ...moved, source: 'override', override: { id: o.id, action: 'move', from: placeOf(from, o.date), to: null } })
    }
  }
  return { courses: courses.sort(compareDayCourse), removed: removed.sort(compareDayCourse) }
}

export function coursesOnDate(date: DateStr, src: TimetableSource): DayInfo {
  if (src.week1Monday === null) return { date, status: 'no_term', week: null, courses: [], removed: [] }
  const week = teachingWeek(date, src.week1Monday)
  const status: DayStatus = week.week < 1 ? 'before_term' : week.inTerm ? 'in_term' : 'after_term'
  const base = week.inTerm ? timetableLessons(date, src) : []
  const { courses, removed } = applyOverrides(date, base, src)
  return { date, status, week, courses, removed }
}
