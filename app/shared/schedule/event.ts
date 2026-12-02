/**
 * 临时活动（6 号分支，开题报告 4.6）：班会、讲座这类只占某一天一段时间的事，不重复、不跨午夜。
 * 排程时当成这天的占用（DayCourses.extra），结束后留「其他占用后」的缓冲。
 * 名字叫 TempEvent，和跨模块事件 AppEvent（events.ts）区分开。
 */
import { isClock, isDateStr, type Clock, type DateStr } from '../timetable'
import { clockMin, isScheduleClock } from './free'

export type EventOrigin = 'manual' | 'chat'

/** 表 event 的一行 */
export interface TempEvent {
  id: number
  title: string
  date: DateStr
  start: Clock
  /** 可以是 '24:00' */
  end: Clock
  origin: EventOrigin
  createdAt: number
}

/** 新加一条临时活动 */
export interface EventInput {
  title: string
  date: DateStr
  start: Clock
  end: Clock
}

export const MAX_EVENT_TITLE = 40

/** 录入检查（页面表单和主进程同一套）；空数组 = 没问题 */
export function validateEventInput(x: EventInput): string[] {
  const e: string[] = []
  if (!x || typeof x !== 'object') return ['活动是空的']
  if (typeof x.title !== 'string' || x.title.trim() === '') e.push('活动名称不能为空')
  else if (x.title.trim().length > MAX_EVENT_TITLE) e.push(`活动名称最多 ${MAX_EVENT_TITLE} 个字`)
  if (!isDateStr(x.date)) e.push('日期不对')
  if (!isClock(x.start) || !isScheduleClock(x.end)) e.push('开始、结束要写成 HH:MM')
  else if (clockMin(x.end) <= clockMin(x.start)) e.push('结束要晚于开始（不能跨过午夜，跨夜的拆成两条）')
  return e
}

/** 排程用的占用：当天第几分钟 */
export function eventBusy(x: Pick<TempEvent, 'title' | 'start' | 'end'>): { startMin: number; endMin: number; name: string } {
  return { startMin: clockMin(x.start), endMin: clockMin(x.end), name: x.title }
}
