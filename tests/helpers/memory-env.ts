/**
 * 记忆 / 主动消息测试（11 号）的环境：todoEnv + 假模型 + 假向量器 + 真的 ChatService / MemoryService / ProactiveService。
 * 假向量器把字的二元组散列到 512 维再归一化：说法相近的句子余弦高，没有 Python 也能测（真 bge 在 test_embed.py 和证据脚本里）。
 */
import type { ChatStreamEvent } from '@shared/chat'
import { ChatService } from '../../app/main/chat'
import type { Embedder, EmbedState } from '../../app/main/embedder'
import type { ChatRequest, ChatResult } from '../../app/main/llm/client'
import { MemoryService } from '../../app/main/memory'
import { ProactiveService } from '../../app/main/proactive'
import { ReminderService } from '../../app/main/reminders'
import { todoEnv, type TodoEnv } from './todo-env'

export type Script = (req: ChatRequest) => Promise<ChatResult> | ChatResult

export const ok = (text: string, extra: Partial<ChatResult> = {}): ChatResult => ({
  ok: true,
  text,
  toolCalls: [],
  provider: 'deepseek',
  model: 'deepseek-flash',
  switched: false,
  offline: null,
  aborted: false,
  firstTokenMs: 5,
  totalMs: 10,
  finishReason: 'stop',
  attempts: [],
  ...extra,
})

export const offline = (): ChatResult => ({ ...ok(''), ok: false, offline: 'no_key', model: null as unknown as string })

export function fakeLlm(script: Script) {
  const calls: ChatRequest[] = []
  return {
    calls,
    async chat(req: ChatRequest): Promise<ChatResult> {
      calls.push(req)
      const r = await script(req)
      if (r.ok && req.onDelta) for (const ch of r.text.match(/.{1,3}/gu) ?? []) req.onDelta(ch)
      return r
    },
  }
}

/** 请求是不是记忆整理 / 人物先开口 */
export const isExtract = (req: ChatRequest) => req.purpose === 'memory'
export const isSpeak = (req: ChatRequest) => req.purpose === 'reminder'

function hashVec(text: string): Float32Array {
  const v = new Float32Array(512)
  const t = text.replace(/[\s\p{P}\p{S}]/gu, '')
  for (let i = 0; i + 1 < t.length; i++) {
    const g = t.slice(i, i + 2)
    let h = 2166136261
    for (const c of g) h = Math.imul(h ^ c.codePointAt(0)!, 16777619)
    v[(h >>> 0) % 512] += 1
  }
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  for (let i = 0; i < 512; i++) v[i] /= n
  return v
}

export class FakeEmbedder implements Embedder {
  readonly model = 'fake-embed'
  st: EmbedState = 'ready'
  calls = 0
  /** true：像识别服务没起来一样返回 null */
  down = false
  async embed(texts: string[]): Promise<Float32Array[] | null> {
    this.calls++
    if (this.down) {
      this.st = 'down'
      return null
    }
    this.st = 'ready'
    return texts.map(hashVec)
  }
  state(): EmbedState {
    return this.st
  }
}

export interface MemoryEnv extends TodoEnv {
  llm: ReturnType<typeof fakeLlm>
  embedder: FakeEmbedder
  chat: ChatService
  memory: MemoryService
  proactive: ProactiveService
  reminders: ReminderService
  stream: ChatStreamEvent[]
}

export function memoryEnv(script: Script, opts: { embedder?: boolean } = {}): MemoryEnv {
  const env = todoEnv()
  const llm = fakeLlm(script)
  const embedder = new FakeEmbedder()
  const stream: ChatStreamEvent[] = []
  const push = (e: ChatStreamEvent) => stream.push(e)
  const chat = new ChatService({ db: env.db, llm, todo: env.todo, push, clock: env.clock })
  const memory = new MemoryService({ db: env.db, llm, embedder: opts.embedder === false ? null : embedder, clock: env.clock })
  chat.setMemoryProvider((q) => memory.retrieve(q))
  const reminders = new ReminderService({ db: env.db, todo: env.todo, clock: env.clock })
  const proactive = new ProactiveService({ db: env.db, chat, memory, reminders, push, clock: env.clock })
  reminders.setWriter(proactive.writer)
  chat.onIdle(() => void proactive.pump())
  memory.onCleared(() => {
    chat.reset()
    proactive.reset()
  })
  return { ...env, llm, embedder, chat, memory, proactive, reminders, stream }
}
