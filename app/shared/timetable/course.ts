/**
 * 课程和上课时段的数据结构，以及录入时的检查。手动录入页、主进程、以后的核对页（10 号）共用同一套检查。
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */
import { parseWeeks } from './weeks'

/** 一门课在一周里的一次课（course_slot 表的一行） */
export interface Slot {
  id: number
  courseId: number
  /** 1 = 星期一 … 7 = 星期日 */
  weekday: number
  startPeriod: number
  endPeriod: number
  /** 上课周位图，见 weeks.ts */
  weeks: number
  /** 周次的写法 */
  weeksText: string
  room: string
}

/** 一门课和它的全部上课时段 */
export interface Course {
  id: number
  name: string
  teacher: string
  slots: Slot[]
}

/** 录入 / 修改一个上课时段。带 id 是改原来那条（保留 id，调课记录会指向它），不带是新加 */
export interface SlotInput {
  id?: number
  weekday: number
  startPeriod: number
  endPeriod: number
  /** 周次写法，保存时解析成位图；解析不了就不让存 */
  weeksText: string
  room: string
}

/** 录入 / 修改一门课。带 id 是改，不带是新建；slots 是这门课全部的时段，没列出来的旧时段会被删掉 */
export interface CourseInput {
  id?: number
  name: string
  teacher: string
  slots: SlotInput[]
}

export const MAX_NAME_LENGTH = 60
export const MAX_ROOM_LENGTH = 40
export const MAX_SLOTS = 14

/** 一条录入错误：where 是哪个格子（name、teacher、slots.0.weeksText …），界面用它把错误放到对应输入框下面 */
export interface InputError {
  where: string
  message: string
}

/** 检查一门课的录入；periodCount 是现在一天几节。没问题返回空数组 */
export function validateCourseInput(input: CourseInput, periodCount: number): InputError[] {
  const errors: InputError[] = []
  const add = (where: string, message: string) => errors.push({ where, message })

  if (typeof input?.name !== 'string' || input.name.trim() === '') add('name', '要填课程名')
  else if (input.name.trim().length > MAX_NAME_LENGTH) add('name', `课程名最多 ${MAX_NAME_LENGTH} 个字`)
  if (typeof input?.teacher !== 'string') add('teacher', '教师应是文字')
  else if (input.teacher.trim().length > MAX_NAME_LENGTH) add('teacher', `教师最多 ${MAX_NAME_LENGTH} 个字`)
  if (input?.id !== undefined && !(Number.isInteger(input.id) && input.id > 0)) add('id', '课程 id 不对')

  if (!Array.isArray(input?.slots) || input.slots.length === 0) {
    add('slots', '至少要有一个上课时间')
    return errors
  }
  if (input.slots.length > MAX_SLOTS) add('slots', `一门课最多 ${MAX_SLOTS} 个上课时间`)

  input.slots.forEach((slot, i) => {
    const at = (field: string) => `slots.${i}.${field}`
    if (slot.id !== undefined && !(Number.isInteger(slot.id) && slot.id > 0)) add(at('id'), '时段 id 不对')
    if (!(Number.isInteger(slot.weekday) && slot.weekday >= 1 && slot.weekday <= 7)) add(at('weekday'), '星期几不对')
    const okStart = Number.isInteger(slot.startPeriod) && slot.startPeriod >= 1 && slot.startPeriod <= periodCount
    const okEnd = Number.isInteger(slot.endPeriod) && slot.endPeriod >= 1 && slot.endPeriod <= periodCount
    if (!okStart || !okEnd) add(at('period'), `节次应在 1–${periodCount} 之间`)
    else if (slot.endPeriod < slot.startPeriod) add(at('period'), '结束节次不能早于开始节次')
    const weeks = parseWeeks(typeof slot.weeksText === 'string' ? slot.weeksText : '')
    if (!weeks.ok) add(at('weeksText'), weeks.error)
    if (typeof slot.room !== 'string') add(at('room'), '教室应是文字')
    else if (slot.room.trim().length > MAX_ROOM_LENGTH) add(at('room'), `教室最多 ${MAX_ROOM_LENGTH} 个字`)
  })

  // 同一门课两个时段撞在同一天同一节、周次又有重叠：多半是录重了
  input.slots.forEach((a, i) => {
    input.slots.slice(i + 1).forEach((b, k) => {
      if (a.weekday !== b.weekday) return
      if (a.endPeriod < b.startPeriod || b.endPeriod < a.startPeriod) return
      const wa = parseWeeks(a.weeksText)
      const wb = parseWeeks(b.weeksText)
      if (wa.ok && wb.ok && (wa.bits & wb.bits) !== 0) {
        add(`slots.${i + k + 1}.period`, `和第 ${i + 1} 个上课时间撞了（同一天、节次和周次都有重叠）`)
      }
    })
  })
  return errors
}
