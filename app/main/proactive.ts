/**
 * 人物主动发起的消息（11 号分支，开题 5.7）。规则是 @shared/proactive 的纯函数，这里只管排队和接线。
 *
 *   问进度、截止风险、已过截止   7 号 ReminderService 定时机（去重、动态间隔、睡觉时段都是它的）；
 *                                这里的 writer.after 收到以后让人物在聊天里说（ChatService.speak），
 *                                生成好了回写提醒条的 body（rewriteBody），模型不可用就说模板。
 *                                上课 / 阶段开始只是报时，仍用模板、不进聊天。
 *   记忆跟进、每天问候           tick(present) 每 30 秒、present() 在「回到桌面」（12 号以前 = 主窗口获得焦点）时：
 *                                planCare 判断（用户在、不在睡觉时段、关心类每小时最多一条、每条记忆只问一次）。
 *
 * 用户正在聊（ChatService 忙）：排队，这一轮结束（ChatService.onIdle）再说；同一个作业排着的旧风险被新的顶掉；
 * 排了 30 分钟还没说出来的提醒不说了（提醒条里有）。删除全部记忆时 reset() 清队列。
 * 日志只记种类、id、排队 / 跳过 / 用了模板，不记说的话和记忆内容。不引用 electron。
 */
import type { ChatStreamEvent } from '@shared/chat'
import {
  REMINDER_QUEUE_MAX_MS,
  REMINDER_SPOKEN,
  afterCare,
  followupBrief,
  followupTemplate,
  greetingBrief,
  greetingTemplate,
  normalizeCareState,
  planCare,
  reminderBrief,
  type CarePlan,
  type CareSpeak,
  type CareState,
} from '@shared/proactive'
import { isQuiet, nowOf, templateWriter, type ReminderWriter } from '@shared/reminders'
import { ChatBusyError, type ChatService, type SpeakRequest, type SpeakResult } from './chat'
import type { Db } from './db'
import { getScheduleConfig } from './db/schedule'
import { getSetting, setSetting } from './db/settings'
import { getDay } from './db/timetable'
import type { Logger } from './log/logger'
import type { MemoryService } from './memory'
import type { ReminderService } from './reminders'

export const CARE_STATE_KEY = 'proactive.state'
const QUEUE_MAX = 10

interface Item {
  key: string
  care: boolean
  req: SpeakRequest
  at: number
  done: (r: SpeakResult | null) => void
}

export interface ProactiveOptions {
  db: Db
  chat: Pick<ChatService, 'speak' | 'busy'>
  memory: Pick<MemoryService, 'dueFollowups' | 'markFollowed'>
  reminders?: Pick<ReminderService, 'rewriteBody'> | null
  /** 推给页面（提醒条重读） */
  push?: (e: ChatStreamEvent) => void
  clock?: () => Date
  log?: Pick<Logger, 'info' | 'warn'>
}

/** 最近说过的（测试、证据用；没有文字） */
export interface SpokenInfo {
  kind: SpeakRequest['kind']
  refId: number | null
  at: number
  templated: boolean
}

export class ProactiveService {
  private queue: Item[] = []
  private speaking: Promise<void> | null = null
  private present = false
  private generation = 0
  /** 说过的（证据、测试用） */
  readonly spoken: SpokenInfo[] = []
  lastPlan: CarePlan | null = null

  /** 交给 ReminderService.setWriter：模板照旧，发出以后让人物在聊天里说 */
  readonly writer: ReminderWriter = {
    compose: (d) => templateWriter.compose(d),
    after: (f) => this.onReminder(f),
  }

  constructor(private opts: ProactiveOptions) {}

  private now(): number {
    return (this.opts.clock ?? (() => new Date()))().getTime()
  }

  private state(): CareState {
    return normalizeCareState(getSetting(this.opts.db, CARE_STATE_KEY))
  }

  /** 「回到桌面」（12 号以前 = 主窗口获得焦点） */
  arrive(): void {
    this.tick(true)
  }

  /** 每 30 秒；present = 用户在不在（不给就沿用上一次） */
  tick(present?: boolean): void {
    if (present !== undefined) this.present = present
    const nowMs = this.now()
    const minute = nowOf(nowMs).minute
    const quiet = isQuiet(minute, getScheduleConfig(this.opts.db))
    // 关心类已经排着一条：等它说完再看
    if (!this.queue.some((q) => q.care)) {
      const plan = planCare({ nowMs, present: this.present, quiet, state: this.state(), due: this.opts.memory.dueFollowups(nowMs) })
      this.lastPlan = plan
      for (const id of plan.skip) {
        if (this.opts.memory.markFollowed(id, 'skipped')) this.opts.log?.info('proactive', '跟进过期，不问了', { memoryId: id })
      }
      if (plan.speak) this.enqueueCare(plan.speak, nowMs)
    }
    void this.pump()
  }

  private enqueueCare(speak: CareSpeak, nowMs: number): void {
    const gen = this.generation
    let req: SpeakRequest
    if (speak.kind === 'followup') {
      req = { kind: 'followup', refId: speak.memoryId, brief: followupBrief(speak.content, speak.greet), fallback: followupTemplate(speak.content), memoryQuery: speak.content }
    } else {
      const courses = getDay(this.opts.db, nowOf(nowMs).date).courses
      req = { kind: 'greeting', refId: null, brief: greetingBrief(), fallback: greetingTemplate(nowMs, courses) }
    }
    this.push({
      key: speak.kind === 'followup' ? `f:${speak.memoryId}` : 'greeting',
      care: true,
      req,
      at: nowMs,
      done: (r) => {
        if (gen !== this.generation) return
        // 说了（哪怕用户中途停了）就算问过：只问一次
        if (speak.kind === 'followup') this.opts.memory.markFollowed(speak.memoryId, 'done')
        setSetting(this.opts.db, CARE_STATE_KEY, afterCare(this.state(), speak, this.now()), this.now())
        void r
      },
    })
  }

  private onReminder(f: Parameters<NonNullable<ReminderWriter['after']>>[0]): void {
    if (f.quiet || !(REMINDER_SPOKEN as readonly string[]).includes(f.kind)) return
    const kind = f.kind as (typeof REMINDER_SPOKEN)[number]
    const gen = this.generation
    this.push({
      // 同一个作业的风险只留最新的一条；问进度每段一条
      key: kind === 'progress_check' ? `p:${f.id}` : `risk:${f.draft.title}`,
      care: false,
      req: { kind, refId: f.id, brief: reminderBrief(kind, f.body), fallback: f.body, memoryQuery: f.draft.title },
      at: this.now(),
      done: (r) => {
        if (gen !== this.generation || !r || r.templated) return
        if (this.opts.reminders?.rewriteBody(f.id, r.text)) this.opts.push?.({ kind: 'changed', scopes: ['reminders'] })
      },
    })
    void this.pump()
  }

  private push(item: Item): void {
    const i = this.queue.findIndex((q) => q.key === item.key)
    if (i >= 0) this.queue.splice(i, 1, item)
    else if (item.care) this.queue.push(item)
    else {
      // 提醒排在关心类前面
      const firstCare = this.queue.findIndex((q) => q.care)
      this.queue.splice(firstCare < 0 ? this.queue.length : firstCare, 0, item)
    }
    if (this.queue.length > QUEUE_MAX) this.queue.splice(0, this.queue.length - QUEUE_MAX)
    this.opts.log?.info('proactive', '排队', { kind: item.req.kind, refId: item.req.refId, queued: this.queue.length })
  }

  /** 空下来就把排着的一条条说掉（ChatService.onIdle 也调它） */
  pump(): Promise<void> {
    if (this.speaking) return this.speaking
    if (!this.queue.length || this.opts.chat.busy()) return Promise.resolve()
    this.speaking = this.drain().finally(() => {
      this.speaking = null
    })
    return this.speaking
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.opts.chat.busy()) {
      const nowMs = this.now()
      const item = this.queue[0]
      if (!item.care && nowMs - item.at > REMINDER_QUEUE_MAX_MS) {
        this.queue.shift()
        this.opts.log?.info('proactive', '排太久了，不说了', { kind: item.req.kind, refId: item.req.refId })
        continue
      }
      if (item.care && isQuiet(nowOf(nowMs).minute, getScheduleConfig(this.opts.db))) {
        this.queue.shift()
        continue
      }
      const gen = this.generation
      let r: SpeakResult | null
      try {
        r = await this.opts.chat.speak(item.req)
      } catch (e) {
        if (e instanceof ChatBusyError) return // 别人抢先了：等 onIdle
        this.opts.log?.warn('proactive', '先开口失败', { kind: item.req.kind, err: e instanceof Error ? e.message : String(e) })
        r = null
      }
      if (gen !== this.generation) return
      const i = this.queue.indexOf(item)
      if (i >= 0) this.queue.splice(i, 1)
      item.done(r)
      this.spoken.push({ kind: item.req.kind, refId: item.req.refId, at: this.now(), templated: r?.templated ?? true })
      if (this.spoken.length > 200) this.spoken.splice(0, this.spoken.length - 200)
    }
  }

  /** 删除全部记忆时：清掉排着的 */
  reset(): void {
    this.generation++
    this.queue = []
  }

  queued(): number {
    return this.queue.length
  }

  /** 等排着的都说完（测试用） */
  async idle(): Promise<void> {
    while (this.speaking) await this.speaking
  }
}
