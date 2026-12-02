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
 * 11 号：
 *   speak(req)  人物先开口（主动消息：问进度、截止风险、记忆跟进、每天问候）：同样拼上下文、流式推给页面、存 chat_message
 *               （标 proactive），不给工具；模型不可用就说调用方给的模板。和 send 共用「同一时间只回一轮」。
 *   persona     当前对话对象（伊蕾娜 / Alice 老师），存 settings 的 chat.persona；聊天记录和摘要按人物分，记忆共用。
 *   reset()     删除全部记忆时：停下正在回的、让页面重读。
 *
 * 同一时间只回一轮：回的时候页面不让再发（发了会报错）。
 * 日志只记 id、轮数、各部分字数、结果，不记聊天内容（模型调用那一行由 LlmClient 记）。
 * 这个文件不引用 electron：推送函数、时钟、模型调用层都从参数进来。
 */
import { randomUUID } from 'node:crypto'
import {
  ELAINA,
  PERSONAS,
  PROMISE_FALLBACK,
  buildContext,
  buildSnapshot,
  correctionText,
  detectFalsePromise,
  isToolName,
  splitRounds,
  type CardActionResult,
  type ChatMessageView,
  type ChatSendResult,
  type ChatStreamEvent,
  type ContextSizes,
  type PersonaId,
  type PromiseIssue,
  type ToolName,
  type ToolOutcome,
  type ToolRecord,
  type Turn,
  type TurnAction,
  isPersonaId,
} from '@shared/chat'
import { speakInstruction, type ProactiveKind } from '@shared/proactive'
import { addDays } from '@shared/timetable'
import type { Db } from './db'
import type { CardDraft, ChatTools } from './chat-tools'
import { addCard, addMessage, contextTurns, getMessage, getSummary, listMessages, setSummary } from './db/chat'
import { toNow } from './db/schedule'
import { getSetting, setSetting } from './db/settings'
import { getDay } from './db/timetable'
import type { ChatResult, LlmClient, LlmMessage, ToolDef } from './llm/client'
import type { Logger } from './log/logger'
import type { TodoService } from './todo'

/** 一句话最多多少字 */
export const MAX_INPUT = 2000
/** 最近 20 轮以外、还没进摘要的对话攒够几轮就做一次摘要 */
export const SUMMARY_EVERY = 4
export const SUMMARY_TIMEOUT_MS = 30_000
/** 一轮里模型 ⇄ 工具最多往返几次（再多就不给工具，让它直接说） */
export const MAX_TOOL_ROUNDS = 4
/** 一次最多执行几个工具调用 */
export const MAX_CALLS_PER_ROUND = 3
/** 找「要多久」看最近几句用户的话（追问以后用户只答「两个小时」也认） */
export const USER_TEXTS = 3
/** 工具执行了、后面模型却连不上时的回复 */
export const TOOLS_THEN_OFFLINE = '（魔法通讯断了一下）刚才的事办好了，结果在下面这张卡片里。'

/** 最近一轮的情况（证据、测试用；不含内容） */
export interface TurnInfo {
  /** 调了几次模型 */
  rounds: number
  tools: { name: string; outcome: ToolOutcome; code: string | null }[]
  /** 第一版回复是不是「嘴上答应」 */
  promiseIssue: PromiseIssue | null
  regenerated: boolean
  /** 重新生成后还是假答应，换成了固定的老实话 */
  fallback: boolean
}

/** 当前对话对象存在 settings 里的名字 */
export const PERSONA_KEY = 'chat.persona'

/** 人物先开口（11 号）：说什么事、断网时说什么 */
export interface SpeakRequest {
  kind: ProactiveKind
  /** 关联的提醒（reminder.id）或记忆（memory.id） */
  refId: number | null
  /** 给模型的事由（speakInstruction 里那段） */
  brief: string
  /** 模型不可用时说的模板 */
  fallback: string
  /** 按什么检索相关记忆（默认用 brief） */
  memoryQuery?: string
}

export interface SpeakResult {
  message: ChatMessageView
  text: string
  /** 用的是模板（模型不可用） */
  templated: boolean
}

/** 相关记忆（11 号实现）：按用户这句话检索，返回几条记忆的文字；出错当作没有 */
export type MemoryProvider = (query: string) => Promise<string[]>

export class ChatBusyError extends Error {
  constructor() {
    super('还在说上一句，等说完或者先点停止')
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
  /** 聊天工具（10 号）；不给就是 9 号那样只聊天 */
  tools?: Pick<ChatTools, 'specs' | 'run' | 'action'>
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
  private idleListeners: (() => void)[] = []
  /** 最近一次上下文各部分的字数（证据、诊断用） */
  lastSizes: ContextSizes | null = null
  /** 最近一轮调了哪些工具、有没有重新生成（证据、测试用） */
  lastTurn: TurnInfo | null = null
  /** 最近一次上下文里最早的那条记录；比它早的该进摘要了 */
  private lastFirstId: number | null = null

  constructor(private opts: ChatServiceOptions) {
    this.clock = opts.clock ?? (() => new Date())
    const saved = getSetting<unknown>(opts.db, PERSONA_KEY)
    this.persona = opts.persona ?? (isPersonaId(saved) ? saved : 'elaina')
  }

  /** 当前对话对象 */
  currentPersona(): PersonaId {
    return this.persona
  }

  /** 切换对话对象（回复中不能切）；页面收到 reset 后重读这个人物的记录 */
  setPersona(id: unknown): PersonaId {
    if (!isPersonaId(id)) throw new Error('没有这个人物')
    if (this.running) throw new ChatBusyError()
    if (id !== this.persona) {
      this.persona = id
      setSetting(this.opts.db, PERSONA_KEY, id, this.clock().getTime())
      this.lastFirstId = null
      this.opts.push({ kind: 'reset', persona: id })
      this.opts.log?.info('chat', '切换了对话对象', { persona: id })
    }
    return this.persona
  }

  /** 一轮（回复或先开口）结束、空下来时调（主动消息排着队的接着说） */
  onIdle(fn: () => void): void {
    this.idleListeners.push(fn)
  }

  /** 删除全部记忆时：停下正在回的那句，让页面重读（记录已经清空） */
  reset(): void {
    this.running?.ctrl.abort()
    this.lastFirstId = null
    this.opts.push({ kind: 'reset', persona: this.persona })
  }

  private release(running: Running): void {
    if (this.running !== running) return
    this.running = null
    for (const fn of this.idleListeners) {
      try {
        fn()
      } catch (e) {
        this.opts.log?.warn('chat', '空闲回调出错', { err: e instanceof Error ? e.message : String(e) })
      }
    }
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
    running.done = this.answer(turnId, content, ctrl.signal).finally(() => this.release(running))
    return { turnId, message }
  }

  /** 停止正在回的那一轮；turnId 不对就什么也不做 */
  stop(turnId?: string): boolean {
    if (!this.running || (turnId && this.running.turnId !== turnId)) return false
    this.running.ctrl.abort()
    return true
  }

  /**
   * 人物先开口（11 号，主动消息）。正在回别的就抛 ChatBusyError（调用方排队，onIdle 时再说）。
   * 返回存进库的那条；用户中途点了停止、一个字没说就是 null。
   */
  speak(req: SpeakRequest): Promise<SpeakResult | null> {
    if (this.running) throw new ChatBusyError()
    const turnId = randomUUID()
    const ctrl = new AbortController()
    const running: Running = { turnId, ctrl, done: Promise.resolve() }
    this.running = running
    const p = this.say(turnId, req, ctrl.signal)
    running.done = p.then(
      () => undefined,
      () => undefined,
    )
    return p.finally(() => this.release(running))
  }

  private async say(turnId: string, req: SpeakRequest, signal: AbortSignal): Promise<SpeakResult | null> {
    const { push, log } = this.opts
    const persona = this.persona
    push({ kind: 'start', turnId, proactive: req.kind, persona })
    let said = ''
    let res: ChatResult | null = null
    try {
      const ctx = await this.context(req.memoryQuery ?? req.brief)
      const messages: LlmMessage[] = [...ctx.messages.map((m) => ({ ...m })), { role: 'system', content: speakInstruction(req.brief) }]
      res = await this.opts.llm.chat({
        purpose: 'reminder',
        messages,
        signal,
        onDelta: (text) => {
          said += text
          push({ kind: 'delta', turnId, text })
        },
        onRestart: (provider) => {
          said = ''
          push({ kind: 'restart', turnId, provider })
        },
      })
    } catch (e) {
      log?.warn('chat', '先开口时出错，用模板', { kind: req.kind, err: e instanceof Error ? e.message : String(e) })
      res = null
    }
    const at = this.clock().getTime()
    const base = { persona, role: 'assistant' as const, proactive: req.kind, refId: req.refId, at }
    let message: ChatMessageView | null = null
    let text = ''
    let templated = false
    if (res?.aborted) {
      if (said.trim()) message = addMessage(this.opts.db, { ...base, content: said.trim(), status: 'stopped' })
      text = said.trim()
    } else if (res?.ok && res.text.trim()) {
      text = res.text.trim()
      message = addMessage(this.opts.db, { ...base, content: text, model: res.model })
    } else {
      templated = true
      text = req.fallback
      if (said) push({ kind: 'restart', turnId, provider: res?.provider ?? 'deepseek', reason: 'regenerate' })
      push({ kind: 'delta', turnId, text })
      message = addMessage(this.opts.db, { ...base, content: text })
    }
    push({ kind: 'done', turnId, message, switched: res?.switched ?? false, offline: null, stopped: res?.aborted ?? false })
    log?.info('chat', '先开口', { kind: req.kind, refId: req.refId, templated, stopped: res?.aborted ?? false, switched: res?.switched ?? false, chars: text.length })
    return message ? { message, text, templated } : null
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
    const tools = this.opts.tools ?? null
    push({ kind: 'start', turnId })
    let result: ChatResult | null = null
    /** 这一版回复里已经说完的几步（工具往返之前说的字）和正在说的这一步 */
    let committed = ''
    let partial = ''
    const records: ToolRecord[] = []
    const cards: CardDraft[] = []
    const turn: TurnInfo = { rounds: 0, tools: [], promiseIssue: null, regenerated: false, fallback: false }
    let finalText = ''
    let failed = false
    try {
      const ctx = await this.context(query)
      this.lastSizes = ctx.sizes
      this.lastFirstId = ctx.firstTurnId
      const messages: LlmMessage[] = ctx.messages.map((m) => ({ ...m }))
      const userTexts = ctx.messages.filter((m) => m.role === 'user').slice(-USER_TEXTS).map((m) => m.content)

      /** 跑一版回复：模型 ⇄ 工具，最多 MAX_TOOL_ROUNDS 次往返；返回这一版说的全部字（null = 模型不可用 / 中止） */
      const attempt = async (): Promise<string | null> => {
        committed = ''
        partial = ''
        for (let round = 0; ; round++) {
          const offer = tools && round < MAX_TOOL_ROUNDS ? tools.specs() : undefined
          turn.rounds++
          result = await this.opts.llm.chat({
            purpose: 'chat',
            messages,
            tools: offer as ToolDef[] | undefined,
            signal,
            onDelta: (text) => {
              partial += text
              push({ kind: 'delta', turnId, text })
            },
            onRestart: (provider) => {
              partial = ''
              push({ kind: 'restart', turnId, provider })
              if (committed) push({ kind: 'delta', turnId, text: committed })
            },
          })
          const r: ChatResult = result
          if (!r.ok) return null
          committed += r.text
          partial = ''
          if (!offer || !r.toolCalls.length) return committed
          messages.push({
            role: 'assistant',
            content: r.text || null,
            tool_calls: r.toolCalls,
            ...(r.provider === 'deepseek' && r.reasoning ? { reasoning_content: r.reasoning } : {}),
          })
          for (const call of r.toolCalls.slice(0, MAX_CALLS_PER_ROUND)) {
            const run = tools!.run(call.function.name, call.function.arguments, { userTexts })
            records.push({ name: run.name, outcome: run.result.outcome, ...(run.result.code ? { code: run.result.code } : {}), message: run.result.message })
            turn.tools.push({ name: run.name, outcome: run.result.outcome, code: run.result.code ?? null })
            if (run.card) cards.push(run.card)
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(run.result) })
          }
          // 一次给太多的，多出来的也要有回应（接口要求每个 tool_call 都有结果）
          for (const call of r.toolCalls.slice(MAX_CALLS_PER_ROUND)) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ outcome: 'error', code: 'failed', message: '一次最多执行 3 个工具，这个没执行' }) })
          }
        }
      }

      let text = await attempt()
      if (text !== null) {
        // 「嘴上答应、没调工具」：清掉这一版，加一条纠正，重新生成一次（SPEC-AI-2）
        const actions = (): TurnAction[] => records.filter((x) => isToolName(x.name)).map((x) => ({ tool: x.name as ToolName, outcome: x.outcome }))
        const issue = detectFalsePromise({ userText: query, reply: text, actions: actions() })
        if (issue) {
          turn.promiseIssue = issue
          turn.regenerated = true
          push({ kind: 'restart', turnId, provider: (result as ChatResult | null)?.provider ?? 'deepseek', reason: 'regenerate' })
          messages.push({ role: 'assistant', content: text })
          messages.push({ role: 'system', content: correctionText(issue) })
          text = await attempt()
          if (text !== null && detectFalsePromise({ userText: query, reply: text, actions: actions() })) {
            turn.fallback = true
            push({ kind: 'restart', turnId, provider: (result as ChatResult | null)?.provider ?? 'deepseek', reason: 'regenerate' })
            push({ kind: 'delta', turnId, text: PROMISE_FALLBACK })
            text = PROMISE_FALLBACK
          }
        }
      }
      if (text !== null) {
        finalText = text.trim()
        if (!finalText) {
          // 只调了工具、一个字没说：给一句兜底，卡片在下面
          finalText = cards.length ? '好了，结果在下面。' : '嗯……'
          push({ kind: 'delta', turnId, text: finalText })
        }
      }
      this.lastTurn = turn
      log?.info('chat', '回了一句', {
        rounds: ctx.rounds,
        ...ctx.sizes,
        ok: (result as ChatResult | null)?.ok ?? false,
        switched: (result as ChatResult | null)?.switched ?? false,
        offline: (result as ChatResult | null)?.offline ?? null,
        stopped: (result as ChatResult | null)?.aborted ?? false,
        llmCalls: turn.rounds,
        tools: turn.tools.map((t) => `${t.name}:${t.outcome}`),
        promiseIssue: turn.promiseIssue,
        regenerated: turn.regenerated,
        fallback: turn.fallback,
      })
    } catch (e) {
      failed = true
      log?.error('chat', '回复出错', { err: e instanceof Error ? e : new Error(String(e)) })
    }

    const res = result as ChatResult | null
    const at = this.clock().getTime()
    const persona = PERSONAS[this.persona] ?? ELAINA
    const base = { persona: this.persona, role: 'assistant' as const, tools: records, at }
    let message: ChatMessageView | null = null
    if (!failed && res?.ok) {
      message = addMessage(this.opts.db, { ...base, content: finalText, model: res.model })
    } else if (res?.aborted) {
      const said = (committed + partial).trim()
      if (said || cards.length) message = addMessage(this.opts.db, { ...base, content: said || '（停下了）', status: 'stopped' })
    } else if (records.length && !failed) {
      // 工具已经执行了，后面那次模型调用失败：照实说，卡片照样留着
      message = addMessage(this.opts.db, { ...base, content: TOOLS_THEN_OFFLINE })
    } else {
      // 两家都不可用，或者程序出错：人物说一句固定的离线回复（开题 5.8）
      message = addMessage(this.opts.db, { ...base, content: persona.offline, status: res && !failed ? 'offline' : 'error' })
    }
    if (message && cards.length) {
      for (const c of cards) addCard(this.opts.db, { messageId: message.id, ...c, at })
      message = getMessage(this.opts.db, message.id) ?? message
    }
    push({
      kind: 'done',
      turnId,
      message,
      switched: res?.switched ?? false,
      offline: failed ? 'unreachable' : res ? res.offline : 'unreachable',
      stopped: res?.aborted ?? false,
    })
    if (res?.ok && !failed) this.maybeSummarize()
  }

  /** 聊天卡片上的按钮（确认调整 / 暂不调整 / 放弃 / 撤销） */
  card(cardId: unknown, action: unknown): CardActionResult {
    if (!this.opts.tools) throw new Error('聊天工具还没接上')
    if (typeof cardId !== 'number' || !Number.isInteger(cardId)) throw new Error('卡片 id 不对')
    if (action !== 'confirm' && action !== 'keep' && action !== 'discard' && action !== 'undo') throw new Error('不认识的操作')
    return this.opts.tools.action(cardId, action)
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
    this.summarizing = this.summarize(this.persona, summary?.content ?? '', old)
      .catch((e) => this.opts.log?.warn('chat', '做摘要失败，下次再试', { err: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        this.summarizing = null
      })
  }

  private async summarize(persona: PersonaId, previous: string, turns: Turn[]): Promise<void> {
    const name = (PERSONAS[persona] ?? ELAINA).name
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
    // 摘要做好之前「删除全部记忆」了：这几轮已经没了，不写
    if (!getMessage(this.opts.db, turns[turns.length - 1].id)) return
    setSummary(this.opts.db, persona, { uptoId, content: r.text.trim().slice(0, 600), updatedAt: this.clock().getTime() })
    this.opts.log?.info('chat', '摘要已更新', { uptoId, rounds: splitRounds(turns).length, chars: r.text.length })
  }
}
