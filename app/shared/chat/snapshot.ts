/**
 * 日程快照（开题 5.3 的【现在】【今日课程】【今日待办】）：每次发消息时实时生成。
 * 数据由调用的人从已有的接口取（主进程：getDay(db, 日期) 和 TodoService.today()），这里只负责写成文字。纯函数。
 * 10 号：阶段、截止后面带〔task_id、block_id〕，模型记进度时不用先查一遍。
 */
import { WEEKDAY_SHORT, toClock, weekdayOf, type DayCourse, type DayInfo } from '../timetable'
import type { Now } from '../schedule'
import { BLOCK_STATE_NAMES, blockState, deadlineText, minutesText, type TodayView } from '../todo'

export interface SnapshotInput {
  now: Now
  today: DayInfo
  /** 明天的课（只写名字和时间）；不给就不写 */
  tomorrow?: DayInfo | null
  todo: TodayView
}

/** 日程快照最多多少字 */
export const SNAPSHOT_MAX = 1200
/** 每一节最多列几项，多的写「还有 N 项」 */
const MAX_ITEMS = 8

function list(items: string[], empty: string): string {
  if (!items.length) return empty
  const shown = items.slice(0, MAX_ITEMS)
  const rest = items.length - shown.length
  return shown.join('；') + (rest > 0 ? `；还有 ${rest} 项` : '')
}

function weekText(day: DayInfo): string {
  if (day.status === 'no_term' || !day.week) return '还没设学期，不知道第几周'
  if (day.status === 'before_term') return '学期还没开始'
  if (day.status === 'after_term') return '学期已经结束'
  return `第${day.week.week}周（${day.week.parity === 'odd' ? '单周' : '双周'}）`
}

function courseState(c: DayCourse, minute: number): string {
  if (minute >= c.endMin) return '（已上完）'
  if (minute >= c.startMin) return '（正在上）'
  return ''
}

export function buildSnapshot(input: SnapshotInput): string {
  const { now, today, todo } = input
  const lines: string[] = []
  lines.push(`【现在】${now.date} ${WEEKDAY_SHORT[weekdayOf(now.date)]} ${toClock(now.minute)}，${weekText(today)}`)

  const courses = today.courses.map((c) => `${c.start}-${c.end} ${c.name}${c.room ? ` ${c.room}` : ''}${courseState(c, now.minute)}${c.override ? '（调过课）' : ''}`)
  const removed = today.removed.map((c) => `${c.name}（${c.start}，${c.override?.action === 'cancel' ? '停课' : '调走了'}）`)
  lines.push(`【今日课程】${list(courses, today.status === 'no_term' ? '不知道（还没设学期）' : '没有课')}${removed.length ? `；不上了：${list(removed, '')}` : ''}`)

  const blocks = todo.blocks.map((b) => {
    const st = blockState(b, now)
    const label = st === 'done' ? '已勾选' : BLOCK_STATE_NAMES[st]
    return `${toClock(b.startMin)}-${toClock(b.endMin)} ${b.title}${b.count > 1 ? `（第${b.index}/${b.count}段）` : ''}（${label}）〔task_id ${b.taskId}，block_id ${b.id}〕`
  })
  lines.push(`【今日待办】${list(blocks, '今天没有安排')}`)

  if (todo.events.length) {
    lines.push(`【临时活动】${list(todo.events.map((e) => `${e.start}-${e.end} ${e.title}`), '')}`)
  }

  const risky = new Map(todo.risks.map((r) => [r.taskId, r]))
  const deadlines = todo.deadlines.map((d) => {
    const r = risky.get(d.taskId)
    const risk = r && r.shortfall > 0 ? (r.overdue ? '，已经过了截止还没做完' : `，按现在的安排截止前还差 ${minutesText(r.shortfall)}`) : ''
    return `${d.title} ${deadlineText(d.deadline, now)}${risk}〔task_id ${d.taskId}〕`
  })
  if (deadlines.length) lines.push(`【截止】${list(deadlines, '')}`)

  if (todo.unplaced.length) lines.push(`【今天放不下】${list(todo.unplaced.map((u) => u.title), '')}`)
  if (todo.confirm.length) lines.push(`【等用户回答「整个写完了吗」】${list(todo.confirm.map((c) => `${c.title}〔task_id ${c.taskId}〕`), '')}`)

  if (input.tomorrow) {
    const t = input.tomorrow
    lines.push(`【明天的课】${list(t.courses.map((c) => `${c.start} ${c.name}`), t.status === 'no_term' ? '不知道' : '没有课')}`)
  }

  const text = lines.join('\n')
  return text.length > SNAPSHOT_MAX ? text.slice(0, SNAPSHOT_MAX - 1) + '…' : text
}
