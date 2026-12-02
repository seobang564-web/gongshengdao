/**
 * 聊天服务（9 号分支，开题 5.2、5.3）。一轮对话：
 *
 *   send(text)  存用户这句 → 马上返回 turnId → 后台：拼上下文 → LlmClient.chat（流式）→ 每段推给页面 → 存回复
 *               → 最近 20 轮以外、还没进摘要的对话攒够 4 轮就压进摘要（后台，失败下次再试）
 *   stop()      停止正在回的这一轮（说出来的半句存成 stopped，不进以后的上下文）
 *
 * 上下文：人设卡 → 规则 → 日程快照（getDay + TodoService.today()，不另写查询）→ 相关记忆（11 号接 setMemoryProvider）
 *         → 更早的摘要 → 最近 20 轮，约 6000 字（@shared/chat 的 buildContext）。
 * 发给模型的只有这些（SPEC-0-3）：摘要请求也只带刚被挤出最近 20 轮的那几轮，不发全部历史。
 *
 * 同一时间只回一轮：回的时候页面不让再发（发了会报错）。
 * 日志只记 id、轮数、各部分字数、结果，不记聊天内容（模型调用那一行由 LlmClient 记）。
 * 这个文件不引用 electron：推送函数、时钟、模型调用层都从参数进来。
 */
import { randomUUID } from 'node:crypto'
import {
  ELAINA,
  PERSONAS,
  buildContext,
  buildSnapshot,
  splitRounds,
  type ChatMessageView,
  type ChatSendResult,
  type ChatStreamEvent,
  type ContextSizes,
  type PersonaId,
  type Turn,
} from '@shared/chat'
import { addDays } from '@shared/timetable'
import type { Db } from './db'
import { addMessage, contextTurns, getSummary, listMessages, setSummary } from './db/chat'
import { toNow } from './db/schedule'
import { getDay } from './db/timetable'
import type { ChatResult, LlmClient } from './llm/client'
import type { Logger } from './log/logger'
import type { TodoService } from './todo'

/** 一句话最多多少字 */
export const MAX_INPUT = 2000
/** 最近 20 轮以外、还没进摘要的对话攒够几轮就做一次摘要 */
export const SUMMARY_EVERY = 4
export const SUMMARY_TIMEOUT_MS = 30_000

/** 相关记忆（11 号实现）：按用户这句话检索，返回几条记忆的文字；出错当作没有 */
export type MemoryProvider = (query: string) => Promise<string[]>

export class ChatBusyError extends Error {
  constructor() {
    super('伊蕾娜还在回上一句，等她说完或者先点停止')
  }
}

export interface ChatServiceOptions {
  db: Db
  llm: Pick<LlmClient, 'chat'>
  todo: Pick<TodoService, 'today'>
  /** 把流推给页面（正式环境是 webContents.send） */
  push: (e: ChatStreamEvent) => void
  clock?: () => Date
  log?: Logger
  persona?: PersonaId
}

interface Running {
  turnId: string
  ctrl: AbortController
  done: Promise<void>
}

export class ChatService {
  private running: Running | null = null
  private summarizing: Promise<void> | null = null
  private memory: MemoryProvider | null = null
  private clock: () => Date
  private persona: PersonaId
  /** 最近一次上下文各部分的字数（证据、诊断用） */
  lastSizes: ContextSizes | null = null
  /** 最近一次上下文里最早的那条记录；比它早的该进摘要了 */
  private lastFirstId: number | null = null

  constructor(private opts: ChatServiceOptions) {
    this.clock = opts.clock ?? (() => new Date())
    this.persona = opts.persona ?? 'elaina'
  }

  /** 11 号接记忆检索 */
  setMemoryProvider(fn: MemoryProvider | null): void {
    this.memory = fn
  }

  history(opts: { before?: number; limit?: number } = {}): ChatMessageView[] {
    return listMessages(this.opts.db, this.persona, opts)
  }

  busy(): boolean {
    return this.running !== null
  }

  /** 发一句：存好马上返回，回复走 push。text 为空、太长、正在回上一句都抛错 */
  send(text: unknown): ChatSendResult {
    if (typeof text !== 'string' || !text.trim()) throw new Error('说点什么再发吧')
    const content = text.trim()
    if (content.length > MAX_INPUT) throw new Error(`一次最多 ${MAX_INPUT} 字`)
    if (this.running) throw new ChatBusyError()
    const message = addMessage(this.opts.db, { persona: this.persona, role: 'user', content, at: this.clock().getTime() })
    const turnId = randomUUID()
    const ctrl = new AbortController()
    const running: Running = { turnId, ctrl, done: Promise.resolve() }
    this.running = running
    running.done = this.answer(turnId, content, ctrl.signal).finally(() => {
      if (this.running === running) this.running = null
    })
    return { turnId, message }
  }

  /** 停止正在回的那一轮；turnId 不对就什么也不做 */
  stop(turnId?: string): boolean {
    if (!this.running || (turnId && this.running.turnId !== turnId)) return false
    this.running.ctrl.abort()
    return true
  }

  /** 等正在回的这一轮和摘要都结束（测试、退出时用） */
  async idle(): Promise<void> {
    await this.running?.done
    await this.summarizing
  }

  /** 拼这一次的上下文（只读） */
  async context(query: string): Promise<ReturnType<typeof buildContext>> {
    const db = this.opts.db
    const summary = getSummary(db, this.persona)
    const turns = contextTurns(db, this.persona, summary?.uptoId ?? 0)
    let memories: string[] = []
    if (this.memory) {
      try {
        memories = await this.memory(query)
      } catch (e) {
        this.opts.log?.warn('chat', '检索记忆失败，这次不带记忆', { err: e instanceof Error ? e.message : String(e) })
      }
    }
    return buildContext({
      persona: PERSONAS[this.persona] ?? ELAINA,
      snapshot: this.snapshot(),
      memories,
      summary: summary?.content ?? null,
      turns,
    })
  }

  /** 日程快照：今天的课和待办、明天的课 */
  snapshot(): string {
    const now = toNow(this.clock())
    const today = getDay(this.opts.db, now.date)
    let tomorrow = null
    try {
      tomorrow = getDay(this.opts.db, addDays(now.date, 1))
    } catch {
      tomorrow = null
    }
    return buildSnapshot({ now, today, tomorrow, todo: this.opts.todo.today() })
  }

  private async answer(turnId: string, query: string, signal: AbortSignal): Promise<void> {
    const { push, log } = this.opts
    push({ kind: 'start', turnId })
    let result: ChatResult | null = null
    let partial = ''
    try {
      const ctx = await this.context(query)
      this.lastSizes = ctx.sizes
      this.lastFirstId = ctx.firstTurnId
      result = await this.opts.llm.chat({
        purpose: 'chat',
        messages: ctx.messages,
        signal,
        onDelta: (text) => {
          partial += text
          push({ kind: 'delta', turnId, text })
        },
        onRestart: (provider) => {
          partial = ''
          push({ kind: 'restart', turnId, provider })
        },
      })
      log?.info('chat', '回了一句', {
        rounds: ctx.rounds,
        ...ctx.sizes,
        ok: result.ok,
        switched: result.switched,
        offline: result.offline,
        stopped: result.aborted,
      })
    } catch (e) {
      log?.error('chat', '回复出错', { err: e instanceof Error ? e : new Error(String(e)) })
    }

    const at = this.clock().getTime()
    const persona = PERSONAS[this.persona] ?? ELAINA
    let message: ChatMessageView | null = null
    if (result?.ok) {
      message = addMessage(this.opts.db, { persona: this.persona, role: 'assistant', content: result.text, model: result.model, at })
    } else if (result?.aborted) {
      if (partial.trim()) message = addMessage(this.opts.db, { persona: this.persona, role: 'assistant', content: partial, status: 'stopped', at })
    } else {
      // 两家都不可用，或者程序出错：人物说一句固定的离线回复（开题 5.8）
      message = addMessage(this.opts.db, {
        persona: this.persona,
        role: 'assistant',
        content: persona.offline,
        status: result ? 'offline' : 'error',
        at,
      })
    }
    push({
      kind: 'done',
      turnId,
      message,
      switched: result?.switched ?? false,
      offline: result ? result.offline : 'unreachable',
      stopped: result?.aborted ?? false,
    })
    if (result?.ok) this.maybeSummarize()
  }

  /** 最近 20 轮以外、还没进摘要的对话攒够 SUMMARY_EVERY 轮就压进摘要（后台） */
  private maybeSummarize(): void {
    if (this.summarizing) return
    const db = this.opts.db
    const summary = getSummary(db, this.persona)
    const turns = contextTurns(db, this.persona, summary?.uptoId ?? 0)
    // 「最近 20 轮」从哪条开始：用刚才拼上下文时实际放进去的最早一条（字数超了会比 20 轮少）
    const firstKept = this.lastFirstId ?? splitRounds(turns).slice(-20)[0]?.[0]?.id ?? Infinity
    const old = turns.filter((t) => t.id < firstKept)
    if (splitRounds(old).length < SUMMARY_EVERY) return
    this.summarizing = this.summarize(summary?.content ?? '', old)
      .catch((e) => this.opts.log?.warn('chat', '做摘要失败，下次再试', { err: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        this.summarizing = null
      })
  }

  private async summarize(previous: string, turns: Turn[]): Promise<void> {
    const name = (PERSONAS[this.persona] ?? ELAINA).name
    const dialog = turns.map((t) => `${t.role === 'user' ? '用户' : name}：${t.content.slice(0, 800)}`).join('\n')
    const r = await this.opts.llm.chat({
      purpose: 'summary',
      stream: false,
      timeoutMs: SUMMARY_TIMEOUT_MS,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content: `你负责整理聊天记录。把「已有摘要」和「新的对话」合并成一段新的摘要，写用户说过的重要事情（计划、心情、在意的事、约定），不超过 500 字，只输出摘要本身。`,
        },
        { role: 'user', content: `已有摘要：${previous || '（无）'}\n\n新的对话：\n${dialog}` },
      ],
    })
    if (!r.ok || !r.text.trim()) throw new Error(r.offline ? `模型不可用（${r.offline}）` : '摘要是空的')
    const uptoId = turns[turns.length - 1].id
    setSummary(this.opts.db, this.persona, { uptoId, content: r.text.trim().slice(0, 600), updatedAt: this.clock().getTime() })
    this.opts.log?.info('chat', '摘要已更新', { uptoId, rounds: splitRounds(turns).length, chars: r.text.length })
  }
}
