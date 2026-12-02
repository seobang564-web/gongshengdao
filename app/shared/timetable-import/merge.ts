/**
 * 导入的课和已有课表怎么合并（方案第 5 节，用户 12-02 同意默认「替换」）。纯函数：算出要新建 / 修改 / 删除什么，
 * 主进程 app/main/db/timetable-import.ts 照着在一个事务里执行；页面的保存确认框用同一份结果显示影响。
 *
 * 替换（换学期重新导入）
 *   按课程名（norm 后相同，同名多门时教师也相同的优先）对上已有的课；对上的课：星期和第几节到第几节都相同的时段
 *   保留原 id（只更新周次、教室），这样它上面的调课记录还在；其余旧时段删掉。导入里没有的旧课整门删掉。
 *   删掉的时段 / 课上的调课记录跟着删（外键级联），确认框里写明条数。
 * 追加
 *   已有的课不动。课程名 + 教师都相同的并成一门、只加新时段；星期、节次、周次完全相同的时段跳过（已经有了）。
 */
import type { Course, CourseInput } from '../timetable/course'
import type { CourseOverride } from '../timetable/override'
import { parseWeeks } from '../timetable/weeks'
import { norm } from './text'
import type { ImportMode } from './types'

export interface ImportPlan {
  mode: ImportMode
  create: CourseInput[]
  /** 带 id 的修改（slots 里带 id 的是保留的旧时段） */
  update: CourseInput[]
  /** 整门删掉的课 id */
  remove: number[]
  summary: ImportSummary
}

export interface ImportSummary {
  addCourses: number
  updateCourses: number
  removeCourses: number
  addSlots: number
  keepSlots: number
  removeSlots: number
  /** 追加时已经有、跳过的时段 */
  skipSlots: number
  /** 会跟着删掉的调课记录 */
  removeOverrides: number
}

const sameTime = (a: { weekday: number; startPeriod: number; endPeriod: number }, b: typeof a) =>
  a.weekday === b.weekday && a.startPeriod === b.startPeriod && a.endPeriod === b.endPeriod

export function planImport(existing: Course[], overrides: CourseOverride[], incoming: CourseInput[], mode: ImportMode): ImportPlan {
  const s: ImportSummary = { addCourses: 0, updateCourses: 0, removeCourses: 0, addSlots: 0, keepSlots: 0, removeSlots: 0, skipSlots: 0, removeOverrides: 0 }
  const create: CourseInput[] = []
  const update: CourseInput[] = []
  const used = new Set<number>()
  const removedSlots = new Set<number>()

  for (const c of incoming) {
    const sameName = existing.filter((e) => !used.has(e.id) && norm(e.name) === norm(c.name))
    const withTeacher = sameName.filter((e) => norm(e.teacher) === norm(c.teacher))
    const match = mode === 'replace' ? (withTeacher[0] ?? sameName[0]) : withTeacher[0]
    if (!match) {
      create.push(c)
      s.addCourses++
      s.addSlots += c.slots.length
      continue
    }
    used.add(match.id)
    if (mode === 'replace') {
      const free = [...match.slots]
      const slots = c.slots.map((slot) => {
        const i = free.findIndex((old) => sameTime(old, slot))
        if (i < 0) {
          s.addSlots++
          return { ...slot }
        }
        const old = free.splice(i, 1)[0]
        s.keepSlots++
        return { ...slot, id: old.id }
      })
      for (const old of free) removedSlots.add(old.id)
      s.removeSlots += free.length
      update.push({ id: match.id, name: c.name, teacher: c.teacher, slots })
      s.updateCourses++
    } else {
      const add = c.slots.filter((slot) => {
        const w = parseWeeks(slot.weeksText)
        const dup = match.slots.some((old) => sameTime(old, slot) && w.ok && old.weeks === w.bits)
        if (dup) s.skipSlots++
        return !dup
      })
      if (!add.length) continue
      s.addSlots += add.length
      s.keepSlots += match.slots.length
      update.push({
        id: match.id,
        name: match.name,
        teacher: match.teacher,
        slots: [
          ...match.slots.map((o) => ({ id: o.id, weekday: o.weekday, startPeriod: o.startPeriod, endPeriod: o.endPeriod, weeksText: o.weeksText, room: o.room })),
          ...add,
        ],
      })
      s.updateCourses++
    }
  }

  const remove = mode === 'replace' ? existing.filter((e) => !used.has(e.id)).map((e) => e.id) : []
  s.removeCourses = remove.length
  const removedCourses = new Set(remove)
  if (mode === 'replace') for (const e of existing) if (removedCourses.has(e.id)) s.removeSlots += e.slots.length
  s.removeOverrides = overrides.filter(
    (o) => removedCourses.has(o.courseId) || (o.slotId !== null && removedSlots.has(o.slotId)),
  ).length
  return { mode, create, update, remove, summary: s }
}
