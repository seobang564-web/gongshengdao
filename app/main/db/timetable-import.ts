/**
 * 导入的课表写库（8 号分支）：按 @shared/timetable-import 的 planImport 算好的方案，在一个事务里删、改、建。
 * 合并规则（替换 / 追加）见 app/shared/timetable-import/merge.ts。
 * 这个文件不引用 electron，测试里直接用内存库测。
 */
import { planImport, type ImportMode, type ImportPlan, type ImportSummary } from '@shared/timetable-import'
import { validateCourseInput, type CourseInput } from '@shared/timetable'
import type { Db } from './db'
import { TimetableInputError, deleteCourse, getOverrides, getPeriods, listCourses, saveCourse } from './timetable'

/** 先检查每门课（节次不能超出现在的节数、周次要能解析……），有问题整批不写 */
function check(db: Db, courses: CourseInput[]): void {
  if (!Array.isArray(courses) || courses.length === 0) throw new TimetableInputError('没有要导入的课')
  const periodCount = getPeriods(db).length
  for (const c of courses) {
    const errors = validateCourseInput(c, periodCount)
    if (errors.length) throw new TimetableInputError(`「${c?.name ?? '?'}」：${errors.map((e) => e.message).join('；')}`, errors)
  }
}

/** 保存前给确认框看：会新建、修改、删除多少（不写库） */
export function previewImport(db: Db, courses: CourseInput[], mode: ImportMode): ImportPlan {
  check(db, courses)
  return planImport(listCourses(db), getOverrides(db), courses, mode)
}

/** 写库：一个事务；任何一门出错全部回滚 */
export function applyImport(db: Db, courses: CourseInput[], mode: ImportMode, now = Date.now()): ImportSummary {
  if (mode !== 'replace' && mode !== 'append') throw new TimetableInputError('保存方式不对')
  check(db, courses)
  return db.transaction(() => {
    const plan = planImport(listCourses(db), getOverrides(db), courses, mode)
    for (const id of plan.remove) deleteCourse(db, id)
    for (const c of plan.update) saveCourse(db, c, now)
    for (const c of plan.create) saveCourse(db, c, now)
    return plan.summary
  })
}
