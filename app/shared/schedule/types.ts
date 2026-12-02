/**
 * 排程的数据类型和默认值（开题报告 4.1、4.3，4 号分支）。
 * 这个目录页面和主进程共用，不引用 Node 或 electron；排程函数是纯函数，「现在几点」由调用方传进来。
 *
 * 时间的写法
 *   日期 DateStr 'YYYY-MM-DD'、钟点 Clock 'HH:MM'：当地日历上的那一天 / 那个钟点（同课表）。
 *   排程块、空闲段用「当天第几分钟」（0–1440）。跨天的比较用「绝对分钟」= 日序号 × 1440 + 当天第几分钟。
 */
import type { TaskKind } from '../events'
import type { Clock, DateStr } from '../timetable'

export type { TaskKind }

/** 每日必做的偏好时段：上午 < 12:00 ≤ 下午 < 18:00 ≤ 晚上 */
export const PREFERRED_PERIODS = ['morning', 'afternoon', 'evening'] as const
export type Preferred = (typeof PREFERRED_PERIODS)[number]
export const PREFERRED_RANGE: Record<Preferred, [number, number]> = {
  morning: [0, 12 * 60],
  afternoon: [12 * 60, 18 * 60],
  evening: [18 * 60, 24 * 60],
}

export const TASK_STATUSES = ['active', 'done', 'archived'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const BLOCK_STATUSES = ['planned', 'done'] as const
export type BlockStatus = (typeof BLOCK_STATUSES)[number]

/** 一周七天都选：位 0 = 星期一 … 位 6 = 星期日 */
export const ALL_WEEKDAYS = 127

/** 任务（表 task） */
export interface Task {
  id: number
  title: string
  kind: TaskKind
  /** 作业的截止（当地日期 + 钟点）；其他两类是 null */
  deadline: { date: DateStr; time: Clock } | null
  /** 预计耗时；每日必做是每天多少分钟 */
  estimateMin: number
  /** 剩余耗时（勾选时由 5 号分支扣）；每日必做不用它 */
  remainingMin: number
  splittable: boolean
  /** 单段最短 / 最长（分钟） */
  minSeg: number
  maxSeg: number
  /** 每日必做的偏好时段，没有是 null */
  preferred: Preferred | null
  /** 每日必做哪几天做（位 0 = 星期一） */
  weekdays: number
  status: TaskStatus
}

/** 作息固定项（表 routine） */
export interface RoutineItem {
  id: number
  name: string
  start: Clock
  end: Clock
  /** 位 0 = 星期一 */
  weekdays: number
  /** 结束后留几分钟；null = 用设置里的 afterOther */
  bufferAfter: number | null
}

/** 排程块（表 schedule_block）；新排出来、还没写库的 id 是 null */
export interface Block {
  id: number | null
  taskId: number
  date: DateStr
  startMin: number
  endMin: number
  status: BlockStatus
  /**
   * 用户在重排确认卡片上点了「暂不调整」、要原样保留的块（6 号分支）：以后每次重排都当成保留块，不挪。
   * 没写就是 false。
   */
  pinned?: boolean
}

/** 作息窗口和缓冲（settings 表的 schedule.config，都可在设置里改） */
export interface ScheduleConfig {
  /** 从几点开始可以安排 */
  dayStart: Clock
  /** 几点以后不再安排；可以写 '24:00' */
  dayEnd: Clock
  /** 上课前路程 */
  beforeClass: number
  /** 下课后路程 */
  afterClassTravel: number
  /** 下课后休息（在路程之后） */
  afterClassRest: number
  /** 其他占用（作息固定项、临时活动）结束后 */
  afterOther: number
  /** 短于它的空闲段不用（开题 4.3：午休后只剩一点时间「太短不用」） */
  minFreeSlot: number
  /** 短于它的空闲段只放每日必做 */
  shortSlot: number
  /** 同一任务同一天两段之间至少隔多久 */
  gapSameTask: number
  /** 新建可分段任务时的单段最短 / 最长 */
  defaultMinSeg: number
  defaultMaxSeg: number
  /** 「截止前空闲充裕」：截止前可用空闲 ≥ ampleRatio × 剩余耗时 */
  ampleRatio: number
  /** 最多往后排几天（含今天） */
  horizonDays: number
}

/** 默认值：开题报告 4.3、4.4 */
export const DEFAULT_SCHEDULE_CONFIG: ScheduleConfig = {
  dayStart: '07:00',
  dayEnd: '23:00',
  beforeClass: 15,
  afterClassTravel: 15,
  afterClassRest: 20,
  afterOther: 10,
  minFreeSlot: 20,
  shortSlot: 30,
  gapSameTask: 20,
  defaultMinSeg: 30,
  defaultMaxSeg: 60,
  ampleRatio: 2,
  horizonDays: 14,
}

/** 一段占用（课程、临时活动），当天第几分钟 */
export interface BusyItem {
  startMin: number
  endMin: number
  name: string
}

/** 某一天的课程（调用方从 getDay 取，已经叠加了调课）和临时活动（6 号分支，表 event） */
export interface DayCourses {
  date: DateStr
  courses: BusyItem[]
  /** 临时活动，结束后留 afterOther */
  extra?: BusyItem[]
}

/** 已同意的每日必做减量（表 daily_reduction） */
export interface DailyReduction {
  taskId: number
  date: DateStr
  minutes: number
}

/** 当前时刻：当地日期 + 当天第几分钟 */
export interface Now {
  date: DateStr
  minute: number
}

export interface PlanInput {
  now: Now
  config: ScheduleConfig
  routine: RoutineItem[]
  tasks: Task[]
  /** 库里现有的块（全部任务的，包括已完成任务的） */
  blocks: Block[]
  reductions: DailyReduction[]
  /** planHorizon 给出的每一天的课程；少一天会报错 */
  days: DayCourses[]
}

/** [开始, 结束)，当天第几分钟 */
export type Span = [number, number]

export interface PlannedBlock extends Block {
  /** true = 原来就有、这次没动（已勾选、已开始或钉住了）；false = 这次新排的 */
  kept: boolean
}

/**
 * 放不下的原因
 *   no_room        空闲不够
 *   no_contiguous  不可分段，空闲总数够，但没有一段够长
 *   overdue        已经过了截止
 */
export const UNPLACED_REASONS = ['no_room', 'no_contiguous', 'overdue'] as const
export type UnplacedReason = (typeof UNPLACED_REASONS)[number]

export interface Unplaced {
  taskId: number
  date: DateStr
  /** 这天应该排、没排进去的分钟数 */
  minutes: number
  reason: UnplacedReason
}

/** 截止风险（开题 4.8）：只列有风险的作业 */
export interface DeadlineRisk {
  taskId: number
  deadline: { date: DateStr; time: Clock }
  /** 剩余耗时 */
  remaining: number
  /** 截止前已经安排的分钟数（保留的未勾选块 + 这次新排的） */
  planned: number
  /** 按这次排程截止前还差多少 = remaining − planned（> 0 才算有风险；deadline_risk 事件用它） */
  shortfall: number
  /** 现在到截止前的空闲（只扣课程、作息、缓冲） */
  freeBeforeDeadline: number
  /** 开题 4.8 的缺口 = remaining − 已安排的保留块 − freeBeforeDeadline，是下限，提醒文案用（可能 ≤ 0） */
  gap: number
  /** 已经过了截止 */
  overdue: boolean
}

/** 每日必做减量建议：不生效，用户同意后才写 daily_reduction */
export interface ReductionSuggestion {
  taskId: number
  date: DateStr
  /** 原来这天要做多少分钟 */
  from: number
  /** 建议改成多少分钟（0 = 今天跳过） */
  to: number
}

export interface DayFreeInfo {
  date: DateStr
  /** 这天可安排的空闲段（今天只算当前时刻之后） */
  slots: Span[]
}

export interface PlanResult {
  /** 排了哪几天 */
  horizon: DateStr[]
  /** 这几天的全部块（保留的 + 新排的），按日期、开始时间、任务 id 排好 */
  blocks: PlannedBlock[]
  free: DayFreeInfo[]
  unplaced: Unplaced[]
  risks: DeadlineRisk[]
  suggestions: ReductionSuggestion[]
}
