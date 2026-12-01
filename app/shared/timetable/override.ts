/**
 * 调课覆盖记录（3 号分支，开题报告 3.6）：停课、改时间、改教室、补课。
 *
 * - 记录怎么叠加到某一天的课上，在 day.ts（coursesOnDate / overrideProblem）。
 * - 这里是：记录和录入的数据结构、录入检查（planOverride：检查 + 调课前后对比 + 撞课警告，不写库）、
 *   一句话描述、当天撞课检测、调课列表。
 * - 设置页的调课列表和添加对话框、主进程写库前的检查（app/main/db/overrides.ts）、
 *   以后 14 号聊天工具 report_course_change 的待确认卡片、6 号的调课冲突检测，都用这一套。
 *
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */
import type { InputError } from './course'
import { coursesOnDate, overrideProblem, slotOccursOn, type DayCourse, type DayInfo, type TimetableSource } from './day'
import { periodLabel } from './periods'
import { WEEKDAY_SHORT, isDateStr, weekdayOf, type DateStr } from './term'

export const OVERRIDE_ACTIONS = ['cancel', 'move', 'room', 'makeup'] as const
export type OverrideAction = (typeof OVERRIDE_ACTIONS)[number]
export const OVERRIDE_ACTION_NAMES: Record<OverrideAction, string> = {
  cancel: '停课',
  move: '改时间',
  room: '改教室',
  makeup: '补课',
}

/** manual：设置页手动加；chat：聊天里模型调 report_course_change 加（14 号分支） */
export type OverrideOrigin = 'manual' | 'chat'

/** 一条调课记录（course_override 表的一行） */
export interface CourseOverride {
  id: number
  action: OverrideAction
  /** 停课 / 改时间 / 改教室：原来上课的那天；补课：补课那天 */
  date: DateStr
  /** 改的是哪个上课时段；补课是 null */
  slotId: number | null
  courseId: number
  /** 改时间：调到哪天；其他是 null */
  newDate: DateStr | null
  /** 改时间 / 补课：第几节到第几节；其他是 null */
  newStart: number | null
  newEnd: number | null
  /** 改教室：新教室；改时间 / 补课：新教室或 null（沿用原来的 / 不写）；停课是 null */
  newRoom: string | null
  note: string
  origin: OverrideOrigin
  /** 毫秒时间戳 */
  createdAt: number
}

/**
 * 添加一条调课。按动作填：
 *   停课    date、slotId
 *   改时间  date、slotId、newDate、newStart、newEnd，newRoom 可选（不填 = 原教室）
 *   改教室  date、slotId、newRoom
 *   补课    date（补课那天）、courseId、newStart、newEnd，newRoom 可选
 * 用不到的字段可以不写，写了也不管。
 */
export interface OverrideInput {
  action: OverrideAction
  date: DateStr
  slotId?: number | null
  courseId?: number | null
  newDate?: DateStr | null
  newStart?: number | null
  newEnd?: number | null
  newRoom?: string | null
  note?: string
}

export const MAX_NOTE_LENGTH = 60
const MAX_ROOM_LENGTH = 40

const isPosInt = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0

/**
 * 检查录入的格式（不看课表）。where：action、date、slotId、courseId、newDate、period、newRoom、note。
 * periodCount 是现在一天几节。
 */
export function validateOverrideInput(input: OverrideInput, periodCount: number): InputError[] {
  const errors: InputError[] = []
  const add = (where: string, message: string) => errors.push({ where, message })
  const action = input?.action
  if (!OVERRIDE_ACTIONS.includes(action)) {
    add('action', '要选停课、改时间、改教室或补课')
    return errors
  }
  if (!isDateStr(input.date)) add('date', '日期不对')
  if (action === 'makeup') {
    if (!isPosInt(input.courseId)) add('courseId', '要选补哪门课')
  } else if (!isPosInt(input.slotId)) {
    add('slotId', '要选是哪一节课')
  }
  if (action === 'move' && !isDateStr(input.newDate)) add('newDate', '要选调到哪天')
  if (action === 'move' || action === 'makeup') {
    const okStart = Number.isInteger(input.newStart) && input.newStart! >= 1 && input.newStart! <= periodCount
    const okEnd = Number.isInteger(input.newEnd) && input.newEnd! >= 1 && input.newEnd! <= periodCount
    if (!okStart || !okEnd) add('period', `节次应在 1–${periodCount} 之间`)
    else if (input.newEnd! < input.newStart!) add('period', '结束节次不能早于开始节次')
  }
  const room = input.newRoom
  if (room !== undefined && room !== null && typeof room !== 'string') add('newRoom', '教室应是文字')
  else if (typeof room === 'string' && room.trim().length > MAX_ROOM_LENGTH) add('newRoom', `教室最多 ${MAX_ROOM_LENGTH} 个字`)
  else if (action === 'room' && (typeof room !== 'string' || room.trim() === '')) add('newRoom', '要填新教室')
  if (input.note !== undefined && typeof input.note !== 'string') add('note', '备注应是文字')
  else if ((input.note ?? '').trim().length > MAX_NOTE_LENGTH) add('note', `备注最多 ${MAX_NOTE_LENGTH} 个字`)
  return errors
}

/** 一天里时间重叠的两节课 */
export interface Clash {
  a: DayCourse
  b: DayCourse
}

/** 当天时间重叠的课（两两列出，a 比 b 早开始或同时开始）。6 号分支检测调课冲突也用它 */
export function findClashes(courses: DayCourse[]): Clash[] {
  const list: Clash[] = []
  for (let i = 0; i < courses.length; i++) {
    for (let k = i + 1; k < courses.length; k++) {
      const a = courses[i]
      const b = courses[k]
      if (a.startMin < b.endMin && b.startMin < a.endMin) list.push({ a, b })
    }
  }
  return list
}

/** 一天在调课前后的样子 */
export interface DayChange {
  date: DateStr
  before: DayInfo
  after: DayInfo
}

/** planOverride 的结果 */
export interface OverridePlan {
  /** 有错就不能存 */
  errors: InputError[]
  /** 能存时，要写进库的那一行（id / origin / createdAt 由写库的那边定） */
  draft: Omit<CourseOverride, 'id' | 'origin' | 'createdAt'> | null
  /** 带了 replace、而这节课这天已经有一条调课时：会被替换掉的那条 */
  replaces: CourseOverride | null
  /** 涉及的日子（原来那天，改时间还有调到的那天）调课前后的课 */
  days: DayChange[]
  /** 警告（不拦）：调来的课、补课和这天别的课时间重叠 */
  clashes: Clash[]
  /** 给人看的一句话 */
  summary: string
}

/**
 * 检查一条调课录入，并算出调课前后的样子；不写库。
 * src 要带上现有的全部调课记录（src.overrides）。
 * replace：这节课这天已经有调课时，换成这条（不带就报错，让用户先撤销那条）。
 */
export function planOverride(input: OverrideInput, src: TimetableSource, opts: { replace?: boolean } = {}): OverridePlan {
  const existing = src.overrides ?? []
  const fail = (errors: InputError[]): OverridePlan => ({ errors, draft: null, replaces: null, days: [], clashes: [], summary: '' })

  const errors = validateOverrideInput(input, src.periods.length)
  if (errors.length) return fail(errors)
  if (src.week1Monday === null) return fail([{ where: 'date', message: '还没设学期，不知道哪天是第几周，先去设学期' }])

  const action = input.action
  const room = typeof input.newRoom === 'string' && input.newRoom.trim() !== '' ? input.newRoom.trim() : null

  // 找到是哪节课 / 哪门课
  let courseId: number
  let slotRoom = ''
  let slot: { id: number; startPeriod: number; endPeriod: number } | null = null
  if (action === 'makeup') {
    const course = src.courses.find((c) => c.id === input.courseId)
    if (!course) return fail([{ where: 'courseId', message: '找不到这门课（可能已经删了）' }])
    courseId = course.id
  } else {
    const course = src.courses.find((c) => c.slots.some((s) => s.id === input.slotId))
    const s = course?.slots.find((x) => x.id === input.slotId)
    if (!course || !s) return fail([{ where: 'slotId', message: '找不到这节课（可能已经删了）' }])
    if (!slotOccursOn(s, input.date, src.week1Monday)) {
      return fail([{ where: 'slotId', message: `按课表，${dayText(input.date)}没有这节「${course.name}」` }])
    }
    courseId = course.id
    slotRoom = s.room
    slot = s
  }

  const draft: NonNullable<OverridePlan['draft']> = {
    action,
    date: input.date,
    slotId: action === 'makeup' ? null : slot!.id,
    courseId,
    newDate: action === 'move' ? input.newDate! : null,
    newStart: action === 'move' || action === 'makeup' ? input.newStart! : null,
    newEnd: action === 'move' || action === 'makeup' ? input.newEnd! : null,
    // 改时间时新教室和原来一样，就当没改
    newRoom: action === 'cancel' ? null : action === 'move' && room === slotRoom ? null : room,
    note: (input.note ?? '').trim(),
  }

  // 没有变化的调课
  if (action === 'room' && draft.newRoom === slotRoom) return fail([{ where: 'newRoom', message: '和原来的教室一样' }])
  if (
    action === 'move' &&
    draft.newDate === draft.date &&
    draft.newStart === slot!.startPeriod &&
    draft.newEnd === slot!.endPeriod
  ) {
    return fail([
      { where: 'period', message: draft.newRoom === null ? '时间没变' : '时间没变；只改教室请选「改教室」' },
    ])
  }

  const nextId = existing.reduce((m, o) => Math.max(m, o.id), 0) + 1
  const record: CourseOverride = { ...draft, id: nextId, origin: 'manual', createdAt: 0 }
  const problem = overrideProblem(record, src)
  if (problem) return fail([{ where: action === 'move' ? 'newDate' : 'date', message: problem }])

  // 一节课一天只能有一条
  const same = slot ? existing.find((o) => o.slotId === slot!.id && o.date === draft.date) ?? null : null
  if (same && !opts.replace) {
    return fail([
      {
        where: 'slotId',
        message: `这节课这天已经有一条调课：${describeOverride(same, src)}。先撤销它，再加新的`,
      },
    ])
  }

  const beforeSrc: TimetableSource = { ...src, overrides: existing }
  const afterSrc: TimetableSource = { ...src, overrides: [...existing.filter((o) => o !== same), record] }
  const dates = [draft.date, ...(draft.newDate && draft.newDate !== draft.date ? [draft.newDate] : [])]
  const days = dates.map((date) => ({ date, before: coursesOnDate(date, beforeSrc), after: coursesOnDate(date, afterSrc) }))
  const clashes = days.flatMap((d) =>
    findClashes(d.after.courses).filter((c) => c.a.override?.id === nextId || c.b.override?.id === nextId),
  )
  return { errors: [], draft, replaces: same, days, clashes, summary: describeOverride(record, src) }
}

/** 「12/4 周四」 */
export function dayText(date: DateStr): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}/${d} ${WEEKDAY_SHORT[weekdayOf(date)]}`
}

/**
 * 一条调课的一句话描述，列表、确认卡片、聊天回复用：
 *   高等数学 · 12/4 周四 1-2节 停课
 *   高等数学 · 12/4 周四 1-2节 → 12/6 周六 3-4节，B201
 *   高等数学 · 12/4 周四 1-2节 教室 A203 → B201
 *   高等数学 · 12/6 周六 3-4节 补课，A203
 */
export function describeOverride(o: CourseOverride, src: Pick<TimetableSource, 'courses'>): string {
  const course = src.courses.find((c) => c.id === o.courseId)
  const name = course?.name ?? '（已删除的课）'
  const slot = course?.slots.find((s) => s.id === o.slotId)
  const orig = `${dayText(o.date)} ${slot ? periodLabel(slot.startPeriod, slot.endPeriod) : ''}`.trim()
  const roomTail = o.newRoom ? `，${o.newRoom}` : ''
  switch (o.action) {
    case 'cancel':
      return `${name} · ${orig} 停课`
    case 'move':
      return `${name} · ${orig} → ${dayText(o.newDate!)} ${periodLabel(o.newStart!, o.newEnd!)}${roomTail}`
    case 'room':
      return `${name} · ${orig} 教室 ${slot?.room || '（没写）'} → ${o.newRoom}`
    case 'makeup':
      return `${name} · ${dayText(o.date)} ${periodLabel(o.newStart!, o.newEnd!)} 补课${roomTail}`
  }
}

/** 调课列表的一行 */
export interface OverrideItem extends CourseOverride {
  courseName: string
  summary: string
  /** 失效的原因；能用是 null */
  problem: string | null
  /** 这条调课涉及的最晚一天（原来那天、调到那天），用来分「接下来 / 已过去」 */
  lastDate: DateStr
}

/** 调课列表：按日期（原来那天）再按 id 排 */
export function overrideItems(src: TimetableSource): OverrideItem[] {
  return (src.overrides ?? [])
    .map((o) => ({
      ...o,
      courseName: src.courses.find((c) => c.id === o.courseId)?.name ?? '（已删除的课）',
      summary: describeOverride(o, src),
      problem: overrideProblem(o, src),
      lastDate: o.newDate && o.newDate > o.date ? o.newDate : o.date,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
}
