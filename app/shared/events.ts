/**
 * 跨模块事件：名字和数据结构都定在这里，主进程、渲染进程、测试共用。
 *
 * 约定
 * - 事件名改了，要连同所有用到的地方一起改（功能分支.md 第 2 节）。
 * - 时刻一律用毫秒时间戳（EpochMs），不传 Date 对象——事件要过 IPC，Date 会被序列化成字符串。
 * - 事件里只放「谁、什么时候、哪一条」，不放聊天内容、密钥这类不能进日志的东西。
 */

/** 毫秒时间戳（Date.now() 的值） */
export type EpochMs = number

/** 日程状态：由课表、待办、作息推出来（22 号分支），桌面按它切场景 */
export const SCHEDULE_STATES = ['wake', 'idle', 'class', 'study', 'sleep'] as const
export type ScheduleState = (typeof SCHEDULE_STATES)[number]

/** 任务三类：课程作业 / 每日必做 / 可调整活动（排程按这个顺序排，见功能分支.md 第 1 节） */
export const TASK_KINDS = ['homework', 'daily', 'flexible'] as const
export type TaskKind = (typeof TASK_KINDS)[number]

/** 提醒的种类：上课前、阶段开始前、阶段结束后问进度 */
export const REMINDER_KINDS = ['class_start', 'block_start', 'progress_check'] as const
export type ReminderKind = (typeof REMINDER_KINDS)[number]

/** 提醒指向的对象：一节课（课表里的上课时段）、一节补课（调课记录，课表里没有时段）、一个排程块 */
export const REMINDER_REF_KINDS = ['course_slot', 'course_override', 'schedule_block'] as const
export type ReminderRefKind = (typeof REMINDER_REF_KINDS)[number]

/** 任务是在哪里被勾掉的：桌面 / 待办卡，或聊天里说做完了 */
export const TASK_DONE_SOURCES = ['card', 'chat'] as const
export type TaskDoneSource = (typeof TASK_DONE_SOURCES)[number]

/**
 * 截止风险的档位，对应提醒重复的间隔（开题 4.8，7 号分支定的）：
 *   1 = 离截止还有 24 小时以上，每 3 小时一次
 *   2 = 6–24 小时（正好 24 小时算这一档），每 1 小时一次
 *   3 = 6 小时以内（正好 6 小时算这一档）或已经过了截止，每 30 分钟一次
 * 实际间隔不短于用户设的最短间隔（app/shared/reminders 的 riskLevel / riskInterval）。
 */
export const DEADLINE_RISK_LEVELS = [1, 2, 3] as const
export type DeadlineRiskLevel = (typeof DEADLINE_RISK_LEVELS)[number]

/**
 * 提醒：桌面上人物挥手；只在应用内 / 桌面显示，不发系统通知（开题 5.7）。
 * 睡觉时段里不发这个事件（提醒只记进库，起床后在提醒列表里看），见 7 号分支 app/main/reminders.ts。
 */
export interface ReminderEvent {
  type: 'reminder'
  /** 库里 reminder 表那一条的 id：页面、桌面、16 号主动消息按它点「知道了」 */
  reminderId: number
  kind: ReminderKind
  ref: { kind: ReminderRefKind; id: number }
  /** 课程名 / 任务名 */
  title: string
  /** 被提醒的那件事开始（progress_check 时是结束）的时刻 */
  at: EpochMs
}

/** 完成一项任务：桌面上人物欢呼；木屋里是 B6（clips_cabin.json 的 trigger 就叫 task_done） */
export interface TaskDoneEvent {
  type: 'task_done'
  taskId: number
  title: string
  source: TaskDoneSource
  at: EpochMs
}

/**
 * 截止风险：按现在的安排，截止前排不完；桌面上人物小跑回屋，同时发系统通知（开题 5.7）。
 * 风险没解除就按 level 的间隔重复发；睡觉时段、用户暂停期间不发。
 */
export interface DeadlineRiskEvent {
  type: 'deadline_risk'
  /** 库里 reminder 表那一条的 id */
  reminderId: number
  taskId: number
  title: string
  deadline: EpochMs
  /** 截止前还差多少分钟排不进去（排程结果的 shortfall，> 0） */
  shortfallMinutes: number
  /** 开题 4.8 的缺口 = 剩余 − 截止前的空闲，是下限，可能 ≤ 0；「今晚至少推进多少」用它 */
  gapMinutes: number
  /** 已经过了截止（只发一次） */
  overdue: boolean
  level: DeadlineRiskLevel
}

/** 日程状态变了 */
export interface ScheduleStateEvent {
  type: 'schedule_state'
  state: ScheduleState
  since: EpochMs
  /** 这个状态预计到什么时候；不知道就是 null */
  until: EpochMs | null
}

export type AppEvent = ReminderEvent | TaskDoneEvent | DeadlineRiskEvent | ScheduleStateEvent
export type AppEventType = AppEvent['type']
export type AppEventOf<T extends AppEventType> = Extract<AppEvent, { type: T }>

export const APP_EVENT_TYPES = [
  'reminder',
  'task_done',
  'deadline_risk',
  'schedule_state',
] as const satisfies readonly AppEventType[]

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isTime = (v: unknown): v is EpochMs => typeof v === 'number' && Number.isFinite(v) && v >= 0
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0
const isOneOf = <T>(list: readonly T[], v: unknown): v is T => list.includes(v as T)

/**
 * 运行时检查：事件会过 IPC，也可能来自工具调用，收到以后先过这一关，
 * 免得一条结构不对的事件让状态机走错。
 */
export function isAppEvent(v: unknown): v is AppEvent {
  if (!isObj(v)) return false
  switch (v.type) {
    case 'reminder':
      return (
        isId(v.reminderId) &&
        isOneOf(REMINDER_KINDS, v.kind) &&
        isObj(v.ref) &&
        isOneOf(REMINDER_REF_KINDS, v.ref.kind) &&
        isId(v.ref.id) &&
        typeof v.title === 'string' &&
        isTime(v.at)
      )
    case 'task_done':
      return (
        isId(v.taskId) &&
        typeof v.title === 'string' &&
        isOneOf(TASK_DONE_SOURCES, v.source) &&
        isTime(v.at)
      )
    case 'deadline_risk':
      return (
        isId(v.reminderId) &&
        isId(v.taskId) &&
        typeof v.title === 'string' &&
        isTime(v.deadline) &&
        typeof v.shortfallMinutes === 'number' &&
        v.shortfallMinutes > 0 &&
        typeof v.gapMinutes === 'number' &&
        Number.isFinite(v.gapMinutes) &&
        typeof v.overdue === 'boolean' &&
        isOneOf(DEADLINE_RISK_LEVELS, v.level)
      )
    case 'schedule_state':
      return (
        isOneOf(SCHEDULE_STATES, v.state) && isTime(v.since) && (v.until === null || isTime(v.until))
      )
    default:
      return false
  }
}
