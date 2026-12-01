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

/** 提醒指向的对象：一节课、一个排程块 */
export const REMINDER_REF_KINDS = ['course_slot', 'schedule_block'] as const
export type ReminderRefKind = (typeof REMINDER_REF_KINDS)[number]

/** 任务是在哪里被勾掉的：桌面 / 待办卡，或聊天里说做完了 */
export const TASK_DONE_SOURCES = ['card', 'chat'] as const
export type TaskDoneSource = (typeof TASK_DONE_SOURCES)[number]

/**
 * 截止风险的档位，对应提醒重复的间隔：1 = 每 3 小时，2 = 每 1 小时，3 = 每 30 分钟。
 * 具体按离截止多近升档，由 7 号分支（reminders）定。
 */
export const DEADLINE_RISK_LEVELS = [1, 2, 3] as const
export type DeadlineRiskLevel = (typeof DEADLINE_RISK_LEVELS)[number]

/** 提醒：桌面上人物挥手，同时发系统通知 */
export interface ReminderEvent {
  type: 'reminder'
  kind: ReminderKind
  ref: { kind: ReminderRefKind; id: number }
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

/** 截止风险：按现在的安排，截止前排不完；桌面上人物小跑回屋 */
export interface DeadlineRiskEvent {
  type: 'deadline_risk'
  taskId: number
  title: string
  deadline: EpochMs
  /** 截止前还差多少分钟排不进去 */
  shortfallMinutes: number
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
        isId(v.taskId) &&
        typeof v.title === 'string' &&
        isTime(v.deadline) &&
        typeof v.shortfallMinutes === 'number' &&
        v.shortfallMinutes > 0 &&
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
