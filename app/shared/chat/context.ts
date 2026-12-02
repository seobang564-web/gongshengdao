/**
 * 上下文拼装（开题 5.3）：人设卡 → 规则 → 日程快照 → 相关记忆 → 更早的摘要 → 最近 20 轮，合计约 6000 字。
 *
 * - 前五部分合成一条 system 消息；最近的对话按原样放 user / assistant。
 * - 记忆是 11 号的：这里留好位置，没有记忆时这一节不出现。
 * - 超了总字数，从最近 20 轮里最老的一轮往外挤（挤出去的由主进程压进摘要）；最新这一轮永远保留，太长的截断。
 * 纯函数，sizes 只有各部分的字数（证据和日志只记它）。
 */
import { personaText, type PersonaCard } from './persona'
import { rulesText } from './rules'
import { SNAPSHOT_MAX } from './snapshot'

export const CONTEXT_BUDGET = 6000
export const MAX_ROUNDS = 20
export const MEMORY_MAX = 800
export const SUMMARY_MAX = 600
/** 单条消息最多放多少字（太长的截断，只影响发给模型的，不改记录） */
export const MESSAGE_MAX = 1500

export interface Turn {
  id: number
  role: 'user' | 'assistant'
  content: string
  /** 这句回复执行过工具（10 号）：在它后面另起一条 system 记录，不混进回复里，免得模型学着写 */
  note?: string
}

export interface ContextInput {
  persona: PersonaCard
  rules?: string
  snapshot: string
  memories?: string[]
  summary?: string | null
  /** 摘要之后的聊天记录（只有正常的，离线 / 停止的不算），从早到晚；最后一条一般是用户刚说的 */
  turns: Turn[]
  maxRounds?: number
  budget?: number
}

export interface ContextMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ContextSizes {
  persona: number
  rules: number
  snapshot: number
  memory: number
  summary: number
  turns: number
  total: number
}

export interface ContextResult {
  messages: ContextMessage[]
  sizes: ContextSizes
  /** 放进去了几轮 */
  rounds: number
  /** 放进去的最早一条记录的 id；更早的都该进摘要了（没有记录时是 null） */
  firstTurnId: number | null
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** 按用户的话切成轮：一轮 = 一句用户的话 + 后面的回复（开头没有用户的话的回复自成一轮） */
export function splitRounds(turns: readonly Turn[]): Turn[][] {
  const rounds: Turn[][] = []
  for (const t of turns) {
    if (t.role === 'user' || rounds.length === 0) rounds.push([t])
    else rounds[rounds.length - 1].push(t)
  }
  return rounds
}

export function buildContext(input: ContextInput): ContextResult {
  const budget = input.budget ?? CONTEXT_BUDGET
  const persona = personaText(input.persona)
  const rules = input.rules ?? rulesText()
  const snapshot = clip(input.snapshot, SNAPSHOT_MAX)
  const memory = clip((input.memories ?? []).map((m) => `- ${m}`).join('\n'), MEMORY_MAX)
  const summary = clip(input.summary?.trim() ?? '', SUMMARY_MAX)

  const parts = [`【人设】\n${persona}`, `【规则】\n${rules}`, snapshot]
  if (memory) parts.push(`【相关记忆】\n${memory}`)
  if (summary) parts.push(`【更早的对话摘要】\n${summary}`)
  const system = parts.join('\n\n')

  const all = splitRounds(input.turns).slice(-(input.maxRounds ?? MAX_ROUNDS))
  const kept: Turn[][] = []
  let left = budget - system.length
  for (let i = all.length - 1; i >= 0; i--) {
    const round = all[i].map((t) => ({ ...t, content: clip(t.content, MESSAGE_MAX), note: t.note ? clip(t.note, MESSAGE_MAX) : undefined }))
    const size = round.reduce((n, t) => n + t.content.length + (t.note?.length ?? 0), 0)
    if (kept.length > 0 && size > left) break
    kept.unshift(round)
    left -= size
  }
  const turns = kept.flat()
  const messages: ContextMessage[] = [{ role: 'system', content: system }]
  for (const t of turns) {
    messages.push({ role: t.role, content: t.content })
    if (t.note) messages.push({ role: 'system', content: t.note })
  }
  const turnChars = turns.reduce((n, t) => n + t.content.length + (t.note?.length ?? 0), 0)
  return {
    messages,
    sizes: {
      persona: persona.length,
      rules: rules.length,
      snapshot: snapshot.length,
      memory: memory.length,
      summary: summary.length,
      turns: turnChars,
      total: system.length + turnChars,
    },
    rounds: kept.length,
    firstTurnId: turns[0]?.id ?? null,
  }
}
