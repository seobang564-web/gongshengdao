/**
 * 人物主动发起的消息（11 号分支，开题 5.7）的纯逻辑：什么时候说、说什么事、断网时的模板。
 *
 *   阶段超时问进度、截止风险、已过截止   时机由 7 号的提醒定（每段一次 / 动态间隔），这里只管让人物在聊天里说
 *   记忆跟进时间到了                     每条只问一次；过了 3 天还没见到用户就不问了
 *   今天第一次「回到桌面」               简短问候，提一句今天的课；每天一次
 * 跟进和问候是「关心类」，合起来每小时最多一条；都只在用户「在」、不在睡觉时段的时候说。
 * 不引用 Node 或 electron，「现在」从参数进来。
 */
import type { DayCourse } from '../timetable'
import { nowOf } from '../reminders'

export const PROACTIVE_KINDS = ['progress_check', 'deadline_risk', 'deadline_overdue', 'followup', 'greeting'] as const
export type ProactiveKind = (typeof PROACTIVE_KINDS)[number]

/** 由 7 号的提醒带出来、要人物在聊天里说的种类（上课 / 阶段开始只是报时，仍用模板、不进聊天） */
export const REMINDER_SPOKEN = ['progress_check', 'deadline_risk', 'deadline_overdue'] as const

/** 关心类每小时最多一条 */
export const CARE_INTERVAL_MS = 60 * 60_000
/** 跟进时间过了这么久还没见到用户：不问了 */
export const FOLLOW_STALE_MS = 3 * 86_400_000
/** 提醒排队超过这么久还没说出来（一直在聊）：不说了，提醒条里有 */
export const REMINDER_QUEUE_MAX_MS = 30 * 60_000

export interface CareState {
  /** 哪天问候过（'YYYY-MM-DD'） */
  greetedOn: string | null
  /** 上一条关心类消息的时刻 */
  lastCareAt: number | null
}

export const EMPTY_CARE_STATE: CareState = { greetedOn: null, lastCareAt: null }

export function normalizeCareState(raw: unknown): CareState {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    greetedOn: typeof o.greetedOn === 'string' ? o.greetedOn : null,
    lastCareAt: typeof o.lastCareAt === 'number' && Number.isFinite(o.lastCareAt) ? o.lastCareAt : null,
  }
}

export interface DueFollowup {
  id: number
  content: string
  followAt: number
}

export interface CareInput {
  nowMs: number
  /** 用户在（主窗口在前台；12 号以后是桌面可见） */
  present: boolean
  /** 睡觉时段 */
  quiet: boolean
  state: CareState
  /** 跟进时间到了、还没处理的记忆，从早到晚 */
  due: readonly DueFollowup[]
}

export type CareSpeak =
  | { kind: 'followup'; memoryId: number; content: string; /** 今天还没问候过：顺便打个招呼，问候算这一次 */ greet: boolean }
  | { kind: 'greeting' }

export interface CarePlan {
  /** 过了太久没见到用户，不问了（标 skipped） */
  skip: number[]
  speak: CareSpeak | null
  /** 为什么现在不说（日志、测试用） */
  why: 'ok' | 'absent' | 'quiet' | 'cooldown' | 'nothing'
}

/** 现在要不要说一句关心类的话 */
export function planCare(input: CareInput): CarePlan {
  const { nowMs, state } = input
  const skip = input.due.filter((d) => nowMs - d.followAt > FOLLOW_STALE_MS).map((d) => d.id)
  const fresh = input.due.filter((d) => !skip.includes(d.id))
  if (!input.present) return { skip, speak: null, why: 'absent' }
  if (input.quiet) return { skip, speak: null, why: 'quiet' }
  const today = nowOf(nowMs).date
  const greeted = state.greetedOn === today
  if (!fresh.length && greeted) return { skip, speak: null, why: 'nothing' }
  if (state.lastCareAt !== null && nowMs - state.lastCareAt < CARE_INTERVAL_MS) return { skip, speak: null, why: 'cooldown' }
  if (fresh.length) return { skip, speak: { kind: 'followup', memoryId: fresh[0].id, content: fresh[0].content, greet: !greeted }, why: 'ok' }
  return { skip, speak: { kind: 'greeting' }, why: 'ok' }
}

/** 说完一句关心类的话以后的状态 */
export function afterCare(state: CareState, speak: CareSpeak, nowMs: number): CareState {
  const greeted = speak.kind === 'greeting' || (speak.kind === 'followup' && speak.greet)
  return { greetedOn: greeted ? nowOf(nowMs).date : state.greetedOn, lastCareAt: nowMs }
}

// —— 说什么（给模型的事由）和断网时的模板 ——

/** 人物先开口时加在上下文最后的一条 system 消息 */
export function speakInstruction(brief: string): string {
  return [
    '【现在由你先开口】用户这会儿没有说话，是你主动找用户聊。',
    brief,
    '用一到两句话，口语，符合你的人设；只说这件事，不要编造日程快照里没有的课和任务，不要提「提醒」「系统」「记忆」这些词，不要调用工具。',
  ].join('\n')
}

export function followupBrief(content: string, greet: boolean): string {
  const hello = greet ? '这也是今天第一次见到用户，先简单打个招呼。' : ''
  return `${hello}用户之前跟你说过：「${content}」。这件事的时间已经到了，自然地问一句后来怎么样了。`
}

export function followupTemplate(content: string): string {
  return `对了，之前你说「${content}」，后来怎么样了？`
}

export function greetingBrief(): string {
  return '今天第一次见到用户：简短问候，顺口提一句今天的课（看日程快照；没课就说今天没课）。'
}

export function greetingTemplate(nowMs: number, courses: readonly Pick<DayCourse, 'name' | 'start'>[]): string {
  const h = Math.floor(nowOf(nowMs).minute / 60)
  const hello = h < 11 ? '早。' : h < 18 ? '下午好。' : '晚上好。'
  if (!courses.length) return `${hello}今天没有课。`
  const first = [...courses].sort((a, b) => a.start.localeCompare(b.start))[0]
  return `${hello}今天有 ${courses.length} 节课，第一节是${first.name}，${first.start} 开始。`
}

/** 7 号的提醒交给人物说：意思和数字不能变，换成人物的口吻 */
export function reminderBrief(kind: (typeof REMINDER_SPOKEN)[number], templateText: string): string {
  const what =
    kind === 'progress_check'
      ? '一个学习阶段已经结束 10 分钟了，用户还没勾选。问问他做得怎么样（做完了可以直接跟你说）。'
      : kind === 'deadline_risk'
        ? '有个作业按现在的安排截止前做不完。说明缺口，建议今天推进多少。'
        : '有个作业已经过了截止还没做完。'
  return `${what}\n要告诉用户的事（意思不能变，作业名、时间、数字都不能改）：${templateText}`
}
