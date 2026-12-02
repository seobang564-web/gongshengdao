/**
 * 今日待办（5 号分支）：页面、主进程、测试共用的纯逻辑。不引用 Node / electron，「现在几点」由调用方传进来。
 *
 *   blockState     一段相对现在：未开始 / 进行中 / 等待反馈 / 已完成（开题 4.7：过了结束时间还没勾 = 等待反馈，不存库）
 *   deadlineText   截止标注：「明天 18:00 截止」
 *   buildTodayView 待办卡要的全部：今天的阶段、截止标注、截止风险、放不下的、减量建议、等着回答「整个写完了吗」的任务
 *   summarizeTasks 任务列表页：每个任务做了多少、排了多少、下一段什么时候
 */
import {
  type Block,
  type BlockConflict,
  type DailyReduction,
  type DeadlineRisk,
  type Now,
  type PlanResult,
  type ReductionSuggestion,
  type RoutineItem,
  type ScheduleConfig,
  type Task,
  type TempEvent,
  type TaskKind,
  type Unplaced,
} from '../schedule'
import { WEEKDAY_SHORT, dayNumber, weekdayOf, type Clock, type DateStr } from '../timetable'

export const TASK_KIND_NAMES: Record<TaskKind, string> = {
  homework: '课程作业',
  daily: '每日必做',
  flexible: '可调整活动',
}

/** 一段相对现在的状态 */
export type BlockState = 'upcoming' | 'running' | 'awaiting' | 'done'

export const BLOCK_STATE_NAMES: Record<BlockState, string> = {
  upcoming: '未开始',
  running: '进行中',
  awaiting: '等待反馈',
  done: '已完成',
}

/**
 * 一段相对现在：勾了就是已完成；没勾的，开始之前是未开始，[开始, 结束) 之间是进行中，
 * 到了结束那一分钟还没勾就是等待反馈（开题 4.7）。系统不会因为时间过了就当它做完了。
 */
export function blockState(b: Pick<Block, 'date' | 'startMin' | 'endMin' | 'status'>, now: Now): BlockState {
  if (b.status === 'done') return 'done'
  if (b.date < now.date || (b.date === now.date && now.minute >= b.endMin)) return 'awaiting'
  if (b.date === now.date && now.minute >= b.startMin) return 'running'
  return 'upcoming'
}

/** 某天相对今天的说法：今天 / 明天 / 后天 / 昨天 / 周五（一周内）/ 12月8日 周二 */
export function relativeDay(date: DateStr, today: DateStr): string {
  const d = dayNumber(date) - dayNumber(today)
  if (d === 0) return '今天'
  if (d === 1) return '明天'
  if (d === 2) return '后天'
  if (d === -1) return '昨天'
  const [, m, day] = date.split('-').map(Number)
  if (d > 2 && d < 7) return WEEKDAY_SHORT[weekdayOf(date)]
  return `${m}月${day}日 ${WEEKDAY_SHORT[weekdayOf(date)]}`
}

/** 截止标注：「明天 18:00 截止」；已经过了是「12月8日 周二 18:00 已截止」 */
export function deadlineText(deadline: { date: DateStr; time: Clock }, now: Now): string {
  const passed =
    deadline.date < now.date || (deadline.date === now.date && Number(deadline.time.slice(0, 2)) * 60 + Number(deadline.time.slice(3)) <= now.minute)
  return `${relativeDay(deadline.date, now.date)} ${deadline.time} ${passed ? '已截止' : '截止'}`
}

/** 分钟数说成「1 小时 20 分钟」 */
export function minutesText(n: number): string {
  if (n < 60) return `${n} 分钟`
  const h = Math.floor(n / 60)
  const m = n % 60
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`
}

/** 等着回答「整个写完了吗」：作业 / 可调整活动，剩余耗时扣到 0 了，用户还没说写完（开题 4.7） */
export function awaitingConfirm(t: Task): boolean {
  return t.status === 'active' && t.kind !== 'daily' && t.remainingMin === 0
}

// —— 待办卡 ——

/** 待办卡上的一行（一段） */
export interface TodoBlock {
  id: number
  taskId: number
  title: string
  kind: TaskKind
  date: DateStr
  startMin: number
  endMin: number
  status: Block['status']
  /** 这个任务的第几段（按日期、开始时间数，含以前几天的） / 一共几段 */
  index: number
  count: number
  /** 「暂不调整」钉住的（6 号分支） */
  pinned: boolean
  /** 和谁冲突（「班会 19:30–20:00」），待办卡标红；不冲突是 null（6 号分支） */
  conflict: string | null
}

export interface TodoDeadline {
  taskId: number
  title: string
  deadline: { date: DateStr; time: Clock }
}

export type Titled<T> = T & { title: string; kind: TaskKind }

export interface TodayView {
  date: DateStr
  /** 今天的阶段，按开始时间排 */
  blocks: TodoBlock[]
  /** 卡片底部的截止标注：今天有阶段的作业、有风险的作业，按截止从早到晚 */
  deadlines: TodoDeadline[]
  /** 截止风险：按这次排程截止前排不完的作业（含已过截止的） */
  risks: Titled<DeadlineRisk>[]
  /** 今天放不下的每日必做、可调整活动（作业看 risks，不在这里） */
  unplaced: Titled<Unplaced>[]
  /** 今天的每日必做减量建议（不生效，用户同意才写） */
  suggestions: Titled<ReductionSuggestion>[]
  /** 今天已同意的减量 */
  reductions: Titled<DailyReduction>[]
  /** 等着回答「整个写完了吗」的任务 */
  confirm: { taskId: number; title: string; kind: TaskKind }[]
  /** 今天的临时活动（6 号分支），按开始时间排 */
  events: TempEvent[]
}

export interface TodayInput {
  date: DateStr
  tasks: readonly Task[]
  /** 库里的块（至少要有这些任务的全部块，数段数要用） */
  blocks: readonly Block[]
  reductions: readonly DailyReduction[]
  /** 最近一次排程的结果；还没排过是 null */
  plan: Pick<PlanResult, 'risks' | 'unplaced' | 'suggestions'> | null
  /** 今天的临时活动（6 号分支）；不给就是没有 */
  events?: readonly TempEvent[]
  /** 块和占用的冲突（findConflicts 的结果，6 号分支）；不给就是没有 */
  conflicts?: readonly BlockConflict[]
}

const byTime = (a: Block, b: Block) =>
  (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.startMin - b.startMin || a.endMin - b.endMin || (a.id ?? 0) - (b.id ?? 0)

export function buildTodayView(input: TodayInput): TodayView {
  const { date } = input
  const tasks = new Map(input.tasks.map((t) => [t.id, t]))
  const titled = <T extends { taskId: number }>(x: T): Titled<T> | null => {
    const t = tasks.get(x.taskId)
    return t ? { ...x, title: t.title, kind: t.kind } : null
  }
  const keep = <T>(x: T | null): x is T => x !== null

  // 每个任务的段按时间排好，数第几段
  const byTask = new Map<number, Block[]>()
  for (const b of [...input.blocks].sort(byTime)) {
    const list = byTask.get(b.taskId) ?? []
    list.push(b)
    byTask.set(b.taskId, list)
  }
  const blocks: TodoBlock[] = []
  for (const b of [...input.blocks].sort(byTime)) {
    const t = tasks.get(b.taskId)
    if (b.date !== date || b.id === null || !t) continue
    // 每日必做按天算：只数当天的段
    const list = byTask.get(b.taskId)!.filter((x) => t.kind !== 'daily' || x.date === date)
    blocks.push({
      id: b.id,
      taskId: b.taskId,
      title: t.title,
      kind: t.kind,
      date: b.date,
      startMin: b.startMin,
      endMin: b.endMin,
      status: b.status,
      index: list.indexOf(b) + 1,
      count: list.length,
      pinned: b.pinned === true,
      conflict: input.conflicts?.find((c) => c.blockId === b.id)?.with ?? null,
    })
  }

  const active = (taskId: number) => tasks.get(taskId)?.status === 'active'
  const risks = (input.plan?.risks ?? []).filter((r) => active(r.taskId)).map(titled).filter(keep)
  const unplaced = (input.plan?.unplaced ?? [])
    .filter((u) => u.date === date && active(u.taskId) && tasks.get(u.taskId)!.kind !== 'homework')
    .map(titled)
    .filter(keep)
  const suggestions = (input.plan?.suggestions ?? []).filter((s) => s.date === date && active(s.taskId)).map(titled).filter(keep)
  const reductions = input.reductions.filter((r) => r.date === date && active(r.taskId)).map(titled).filter(keep)

  const deadlineIds = new Set<number>([...blocks.map((b) => b.taskId), ...risks.map((r) => r.taskId)])
  const deadlines = [...deadlineIds]
    .map((id) => tasks.get(id))
    .filter((t): t is Task => !!t && t.kind === 'homework' && t.deadline !== null && t.status === 'active')
    .sort((a, b) => `${a.deadline!.date} ${a.deadline!.time}`.localeCompare(`${b.deadline!.date} ${b.deadline!.time}`) || a.id - b.id)
    .map((t) => ({ taskId: t.id, title: t.title, deadline: t.deadline! }))

  const confirm = input.tasks
    .filter(awaitingConfirm)
    .sort((a, b) => a.id - b.id)
    .map((t) => ({ taskId: t.id, title: t.title, kind: t.kind }))

  const events = (input.events ?? []).filter((x) => x.date === date).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)

  return { date, blocks, deadlines, risks, unplaced, suggestions, reductions, confirm, events }
}

// —— 任务列表 ——

export interface TaskSummary {
  task: Task
  /** 勾掉的分钟数（每日必做只算今天的） */
  doneMin: number
  /** 还没勾、排在现在之后的分钟数（每日必做只算今天的） */
  plannedMin: number
  /** 过了时间还没勾的段数 */
  awaiting: number
  /** 下一段（还没开始的） */
  next: { date: DateStr; startMin: number; endMin: number } | null
  /** 截止前还差多少分钟排不进去（没风险是 0） */
  shortfall: number
  /** 等着回答「整个写完了吗」 */
  confirm: boolean
}

export function summarizeTasks(
  tasks: readonly Task[],
  blocks: readonly Block[],
  now: Now,
  risks: readonly DeadlineRisk[] = [],
): TaskSummary[] {
  return [...tasks]
    .sort((a, b) => a.id - b.id)
    .map((task) => {
      const mine = blocks.filter((b) => b.taskId === task.id && (task.kind !== 'daily' || b.date === now.date)).sort(byTime)
      const len = (b: Block) => b.endMin - b.startMin
      let doneMin = 0
      let plannedMin = 0
      let awaiting = 0
      let next: TaskSummary['next'] = null
      for (const b of mine) {
        const s = blockState(b, now)
        if (s === 'done') doneMin += len(b)
        else if (s === 'awaiting') awaiting++
        else {
          plannedMin += len(b)
          if (s === 'upcoming' && !next) next = { date: b.date, startMin: b.startMin, endMin: b.endMin }
        }
      }
      const shortfall = risks.find((r) => r.taskId === task.id)?.shortfall ?? 0
      return { task, doneMin, plannedMin, awaiting, next, shortfall, confirm: awaitingConfirm(task) }
    })
}

// —— IPC 的参数和返回值 ——

/** 勾掉一段的结果：askFinished = 剩余耗时扣到 0 了，要问「整个写完了吗」 */
export interface CheckResult {
  task: Task
  askFinished: boolean
}

/** 回答「整个写完了吗」：写完了 / 还有剩余，还要多少分钟 */
export type FinishAnswer = { done: true } | { done: false; moreMin: number }

/** 作息设置页要的全部 */
export interface ScheduleSettings {
  config: ScheduleConfig
  defaults: ScheduleConfig
  routine: RoutineItem[]
}
