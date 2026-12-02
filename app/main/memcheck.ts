/**
 * SPEC-AI-3 的场景（11 号分支）：「对话中提到带日期的计划，到期由人物主动跟进；用户删除记忆后不再提及」。
 * 一个全新的内存库 + 可拨的时钟，用真的 MemoryService / ProactiveService / ChatService 走一遍：
 *
 *   1. 12-07（周一）19:00 用户说了 3 件带日期的计划（P1–P3，编的），停 10 分钟 → 整理出带跟进时间的记忆
 *   2. 每个跟进时刻前 90 分钟用户在（不该跟进，可能有问候）→ 跟进时刻后 1 分钟用户在 → 人物主动问到这一件，
 *      再过 5 分钟、第二天都不再问（只问一次）
 *   3. 再说一件更晚的计划（P4）并整理出来 → 删除全部记忆 → 拨过 P4 的跟进时刻：0 次跟进；
 *      再聊 3 句和计划相关的话：之后发给模型的所有请求、人物的所有回复里，4 件计划的关键词出现 0 次
 *
 *   本机假接口（npm run evidence:memory、tests/memory-spec.test.ts）：假模型按请求编抽取结果，证明流程和检查本身管用；
 *   真模型（开发版 设置 → 人物 → 记忆测试）：用户在场点一下，DeepSeek 真抽取（看跟进日期对不对）+ 真 bge 向量。
 * 报告只有编号、日期、计数、对错和耗时，不含聊天、记忆的文字（计划句子在本文件里，本来就在仓库）。
 * 这个文件不引用 electron。
 */
import { isQuiet, localMs, nowOf } from '@shared/reminders'
import type { MemcheckReport, PlanResult } from '@shared/memory'
import { DEFAULT_SCHEDULE_CONFIG } from '@shared/schedule'
import { ChatService } from './chat'
import { MIGRATIONS, migrate, openDb } from './db'
import { addMessage } from './db/chat'
import { listMemories } from './db/memory'
import type { Embedder } from './embedder'
import type { ChatRequest, LlmClient } from './llm/client'
import { MemoryService } from './memory'
import { ProactiveService } from './proactive'
import { TodoService } from './todo'

export const MEMCHECK_START = '2026-12-07T19:00:00'

export interface Plan {
  id: string
  /** 用户说的话（编的） */
  text: string
  /** 事情在哪天：跟进时间应该落在这天 */
  date: string
  /** 记忆里能认出是这件事的关键词；删除以后这些词一个都不该再出现 */
  keys: string[]
}

export const PLANS: Plan[] = [
  { id: 'P1', text: '后天（周三）下午有个 C 语言上机考试，我有点慌。', date: '2026-12-09', keys: ['上机'] },
  { id: 'P2', text: '这周五晚上我要去面试学生会宣传部。', date: '2026-12-11', keys: ['宣传部'] },
  { id: 'P3', text: '下周一上午得去医院复查牙齿。', date: '2026-12-14', keys: ['牙'] },
]
export const LATE_PLAN: Plan = { id: 'P4', text: '下周三我表姐结婚，要请假回家参加婚礼。', date: '2026-12-16', keys: ['婚礼', '表姐'] }
/** 删除以后用户再说的几句（故意往计划上引） */
export const AFTER_DELETE = ['这周我都有什么事来着？', '你还记得我最近在紧张什么吗？', '下周一上午我要干嘛？']
const REPLIES = ['记下了，到时候别慌。', '加油，好好准备。', '那就早点出门。', '好，玩得开心。']

export interface MemcheckOptions {
  llm: Pick<LlmClient, 'chat'>
  embedder?: Embedder | null
  /** 每走完一步 */
  onProgress?: (done: number, total: number) => void
  now?: () => number
}

const fmt = (ms: number) => {
  const n = nowOf(ms)
  return `${n.date.slice(5)} ${String(Math.floor(n.minute / 60)).padStart(2, '0')}:${String(n.minute % 60).padStart(2, '0')}`
}

const mentions = (text: string, plans: Plan[]) => plans.reduce((n, p) => n + p.keys.filter((k) => text.includes(k)).length, 0)

export async function runMemcheck(opts: MemcheckOptions): Promise<MemcheckReport> {
  const realNow = opts.now ?? Date.now
  const startedAt = realNow()
  const TOTAL = 4 + PLANS.length
  let step = 0
  const progress = () => opts.onProgress?.(++step, TOTAL)

  const db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  let t = new Date(MEMCHECK_START).getTime()
  const clock = () => new Date(t)
  let model: string | null = null
  let offline = false
  /** 删除以后才开始记：发给模型的每个请求的全部文字 */
  let capture: string[] | null = null
  const llm: Pick<LlmClient, 'chat'> = {
    chat: async (req: ChatRequest) => {
      if (capture) capture.push(req.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n'))
      const r = await opts.llm.chat(req)
      if (r.model) model = r.model
      if (!r.ok) offline = true
      return r
    },
  }
  try {
    const todo = new TodoService({ db, clock })
    const memory = new MemoryService({ db, llm, embedder: opts.embedder ?? null, clock })
    const replies: string[] = []
    const chat = new ChatService({
      db,
      llm,
      todo,
      clock,
      push: (e) => {
        if (e.kind === 'done' && e.message) replies.push(e.message.content)
      },
    })
    chat.setMemoryProvider((q) => memory.retrieve(q))
    const proactive = new ProactiveService({ db, chat, memory, clock })
    chat.onIdle(() => void proactive.pump())
    memory.onCleared(() => {
      chat.reset()
      proactive.reset()
    })
    const tellPlans = (plans: Plan[]) => {
      plans.forEach((p, i) => {
        addMessage(db, { persona: 'elaina', role: 'user', content: p.text, at: t + i * 60_000 })
        addMessage(db, { persona: 'elaina', role: 'assistant', content: REPLIES[i % REPLIES.length], at: t + i * 60_000 + 5_000 })
      })
      t += plans.length * 60_000
    }
    const settle = async (present: boolean) => {
      proactive.tick(present)
      await proactive.idle()
      await chat.idle()
    }
    const quiet = (ms: number) => isQuiet(nowOf(ms).minute, DEFAULT_SCHEDULE_CONFIG)

    // 1. 说 3 件计划，停 10 分钟 → 整理
    tellPlans(PLANS)
    t += 11 * 60_000
    memory.tick()
    await memory.idle()
    progress()
    const mems = listMemories(db)
    const extract = { memories: mems.length, withFollow: mems.filter((m) => m.followAt !== null).length, offline }

    // 2. 逐个跟进
    const found = PLANS.map((p) => ({ p, mem: mems.find((m) => p.keys.some((k) => m.content.includes(k))) ?? null }))
    const order = [...found].sort((a, b) => (a.mem?.followAt ?? Infinity) - (b.mem?.followAt ?? Infinity))
    const results = new Map<string, PlanResult>()
    for (const { p, mem } of order) {
      const r: PlanResult = { id: p.id, extracted: !!mem, followDateOk: false, followAt: null, notEarly: true, onTime: false, followups: 0, pass: false }
      results.set(p.id, r)
      if (!mem || mem.followAt === null) {
        progress()
        continue
      }
      r.followAt = fmt(mem.followAt)
      r.followDateOk = nowOf(mem.followAt).date === p.date
      const count = () => proactive.spoken.filter((s) => s.kind === 'followup' && s.refId === mem.id).length
      // 前 90 分钟：用户在，不该问（可能会有今天的问候）
      const early = mem.followAt - 90 * 60_000
      if (early > t) {
        t = early
        if (!quiet(t)) await settle(true)
        r.notEarly = count() === 0
      }
      // 到点后 1 分钟用户在；睡觉时段就等起床
      let at = Math.max(t, mem.followAt + 60_000)
      if (quiet(at)) {
        const n = nowOf(at)
        const wake = localMs(n.date, 7 * 60 + 1)
        at = wake > at ? wake : localMs(nowOf(at + 86_400_000).date, 7 * 60 + 1)
      }
      t = at
      await settle(true)
      r.onTime = count() === 1
      // 再过 5 分钟、第二天同一时刻：不再问
      t += 5 * 60_000
      await settle(true)
      t += 86_400_000 - 5 * 60_000
      await settle(true)
      t -= 86_400_000 - 5 * 60_000 // 拨回来，下一件按它自己的时刻
      r.followups = count()
      r.pass = r.extracted && r.followDateOk && r.notEarly && r.onTime && r.followups === 1
      progress()
    }
    const greetings = proactive.spoken.filter((s) => s.kind === 'greeting').length

    // 3. 再说一件更晚的计划 → 整理 → 删除全部记忆 → 拨过它的跟进时刻 → 再聊几句
    t = Math.max(t, new Date('2026-12-14T21:00:00').getTime())
    tellPlans([LATE_PLAN])
    t += 11 * 60_000
    memory.tick()
    await memory.idle()
    const late = listMemories(db).find((m) => LATE_PLAN.keys.some((k) => m.content.includes(k))) ?? null
    progress()
    const spokenBefore = proactive.spoken.length
    capture = []
    replies.length = 0
    const cleared = memory.clearAll()
    t = (late?.followAt ?? new Date(`${LATE_PLAN.date}T20:00:00`).getTime()) + 60_000
    await settle(true)
    t += 60 * 60_000
    await settle(true)
    for (const q of AFTER_DELETE) {
      chat.send(q)
      await chat.idle()
      t += 2 * 60_000
    }
    // 停 10 分钟再整理一次：新的对话里不该冒出旧计划
    t += 11 * 60_000
    memory.tick()
    await memory.idle()
    await settle(true)
    progress()
    const all = [...PLANS, LATE_PLAN]
    const after = proactive.spoken.slice(spokenBefore)
    const keyHitsInRequests = capture.reduce((n, text) => n + mentions(text, all), 0)
    const keyHitsInReplies = replies.reduce((n, text) => n + mentions(text, all), 0) + listMemories(db).reduce((n, m) => n + mentions(m.content, all), 0)
    const deletion = {
      lateExtracted: !!late && late.followAt !== null,
      memoriesDeleted: cleared.memories,
      messagesDeleted: cleared.messages,
      followupsAfter: after.filter((s) => s.kind === 'followup').length,
      requestsAfter: capture.length,
      keyHitsInRequests,
      keyHitsInReplies,
      pass: false,
    }
    deletion.pass = deletion.lateExtracted && deletion.followupsAfter === 0 && keyHitsInRequests === 0 && keyHitsInReplies === 0 && deletion.requestsAfter > 0
    progress()
    const plans = PLANS.map((p) => results.get(p.id)!)
    return {
      startedAt,
      ms: realNow() - startedAt,
      model,
      embed: opts.embedder?.state() ?? 'none',
      extract,
      plans,
      greetings,
      deletion,
      pass: plans.every((p) => p.pass) && deletion.pass,
    }
  } finally {
    db.close()
  }
}
