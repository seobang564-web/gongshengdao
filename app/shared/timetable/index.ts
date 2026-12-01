/** 课表的纯逻辑：周次、教学周、节次、按天查课、调课。页面和主进程共用，详细说明在各个文件开头。 */
export * from './weeks'
export * from './term'
export * from './periods'
export * from './course'
export * from './day'
export * from './override'

import type { Course } from './course'
import type { CourseOverride } from './override'
import type { PeriodRule, PeriodTime } from './periods'
import type { DateStr } from './term'

/** 课表页、设置页一次取齐的东西 */
export interface TimetableData {
  /** 第 1 周周一；还没设是 null */
  week1Monday: DateStr | null
  /** 现在的节次（行数就是一天几节） */
  periods: PeriodTime[]
  /** 上次保存节次时用的设置；没保存过是默认值 */
  rule: PeriodRule
  courses: Course[]
  /** 全部调课记录（按 id 排），周视图和调课页自己叠加 / 列表 */
  overrides: CourseOverride[]
}

/** 设学期：「date 那天是第 week 周」，星期几按 date 自己算 */
export interface TermInput {
  date: DateStr
  week: number
}

/** 存节次：设置和（可能手改过的）各节起止 */
export interface PeriodsInput {
  rule: PeriodRule
  rows: PeriodTime[]
}
