/**
 * 排程测试共用的数据：开题报告 4.3 的课表和作息、造任务和输入的小工具。
 *
 * 课表：第 8 周周四（2026-10-22，双周），默认节次（开题 3.5）下
 *   高等数学 1-2 节 08:00–09:35 A203、计算机网络 3-4 节 10:00–11:35 B305（双周）、大学物理实验 5-6 节 14:00–15:35 实验楼402；
 *   线性代数是单周课，这天不上。课程走 2、3 号分支的 coursesOnDate（和主进程的 getDay 同一套）。
 */
import {
  DEFAULT_SCHEDULE_CONFIG,
  planHorizon,
  type Block,
  type DayCourses,
  type Now,
  type PlanInput,
  type RoutineItem,
  type ScheduleConfig,
  type Task,
} from '@shared/schedule'
import {
  DEFAULT_PERIOD_RULE,
  coursesOnDate,
  derivePeriods,
  parseWeeks,
  week1MondayFrom,
  type Course,
  type DateStr,
  type TimetableSource,
} from '@shared/timetable'

export const THU = '2026-10-22'
export const FRI = '2026-10-23'

function weeks(text: string): number {
  const r = parseWeeks(text)
  if (!r.ok) throw new Error(r.error)
  return r.bits
}

let slotId = 0
function course(id: number, name: string, slots: [number, number, number, string, string][]): Course {
  return {
    id,
    name,
    teacher: '',
    slots: slots.map(([weekday, a, b, w, room]) => ({
      id: ++slotId,
      courseId: id,
      weekday,
      startPeriod: a,
      endPeriod: b,
      weeks: weeks(w),
      weeksText: w,
      room,
    })),
  }
}

/** 开题 4.3 的课表（周四三门课；周五只有一门线性代数 1-2 节，给跨天的例子用） */
export const TIMETABLE: TimetableSource = {
  week1Monday: week1MondayFrom(THU, 8),
  periods: derivePeriods(DEFAULT_PERIOD_RULE),
  courses: [
    course(1, '高等数学', [[4, 1, 2, '1-16周', 'A203']]),
    course(2, '计算机网络', [[4, 3, 4, '2-16周(双)', 'B305']]),
    course(3, '大学物理实验', [[4, 5, 6, '1-8,10-16周', '实验楼402']]),
    course(4, '线性代数', [[4, 7, 8, '1-15周(单)', 'C101'], [5, 1, 2, '1-16周', 'C101']]),
  ],
  overrides: [],
}

/** 某天的课程（排程输入的格式） */
export function dayCourses(date: DateStr, src: TimetableSource = TIMETABLE): DayCourses {
  return {
    date,
    courses: coursesOnDate(date, src).courses.map((c) => ({ startMin: c.startMin, endMin: c.endMin, name: c.name })),
  }
}

/** 默认作息 = 迁移 004 里写进去的四项 */
export const ROUTINE: RoutineItem[] = [
  { id: 1, name: '起床洗漱', start: '07:00', end: '07:10', weekdays: 127, bufferAfter: 0 },
  { id: 2, name: '早饭、去教室', start: '07:35', end: '08:00', weekdays: 127, bufferAfter: null },
  { id: 3, name: '午饭午休', start: '11:40', end: '13:30', weekdays: 127, bufferAfter: null },
  { id: 4, name: '晚饭和洗漱', start: '17:30', end: '19:20', weekdays: 127, bufferAfter: null },
]

export function task(p: Partial<Task> & Pick<Task, 'id' | 'kind'>): Task {
  const est = p.estimateMin ?? 60
  return {
    title: `任务${p.id}`,
    deadline: null,
    estimateMin: est,
    remainingMin: p.remainingMin ?? est,
    splittable: p.kind !== 'daily',
    minSeg: 30,
    maxSeg: 60,
    preferred: null,
    weekdays: 127,
    status: 'active',
    ...p,
  }
}

/** 'HH:MM' → 分钟 */
export const m = (clock: string) => {
  const [h, mm] = clock.split(':').map(Number)
  return h * 60 + mm
}

/** 拼一份排程输入；课程按 planHorizon 要的日子自动从 TIMETABLE 取 */
export function makeInput(o: {
  now: Now
  tasks: Task[]
  blocks?: Block[]
  config?: Partial<ScheduleConfig>
  routine?: RoutineItem[]
  reductions?: PlanInput['reductions']
  src?: TimetableSource
  extra?: Record<DateStr, DayCourses['extra']>
}): PlanInput {
  const config = { ...DEFAULT_SCHEDULE_CONFIG, ...o.config }
  return {
    now: o.now,
    config,
    routine: o.routine ?? ROUTINE,
    tasks: o.tasks,
    blocks: o.blocks ?? [],
    reductions: o.reductions ?? [],
    days: planHorizon(o.now, o.tasks, config).map((date) => ({ ...dayCourses(date, o.src), extra: o.extra?.[date] })),
  }
}
