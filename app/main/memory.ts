/**
 * 记忆（11 号分支，开题 5.5）：抽取、合并去重、检索、删除。
 *
 *   tick()        每 30 秒（和提醒同一个定时器）：最后一条聊天已经停了 10 分钟、cursor 之后有用户说的话 → 整理一次；
 *                 向量模型可用时把还没向量化的补上。
 *   extract()     cursor 之后的对话（所有人物，只有正常的）→ 模型（purpose 'memory'）抽条目 → 本机向量化
 *                 → 和已有记忆合并去重 → 写库、cursor 前移（一个事务）。失败 cursor 不动，10 分钟后再试。
 *   retrieve(q)   给 ChatService.setMemoryProvider：这句话向量化 → 0.6 相似度 + 0.25 重要度 + 0.15 新近度 → 前 5 条。
 *   clearAll()    删除全部记忆，连聊天记录一起清（不然下次抽取又会从旧记录里恢复）；课表、任务、作息保留。
 *                 正在进行的整理作废（代数计数），通知 ChatService / ProactiveService 停下、清队列。
 *
 * 向量模型（bge-small-zh，识别服务里）不可用时：照样抽取、存库（向量为空），合并和检索用字的二元组重合度。
 * 发给模型的只有 cursor 之后这段对话（本来就发过给模型），不带已有记忆（SPEC-0-3）。
 * 日志只记条数、分数、耗时，不记聊天和记忆的文字。不引用 electron。
 */
import {
  IDLE_MS,
  extractionPrompt,
  memoryLines,
  mergePlan,
  parseExtraction,
  rankMemories,
  type MemoryCandidate,
  type MemoryItem,
  type MemoryStatus,
} from '@shared/memory'
import { PERSONAS } from '@shared/chat'
import type { Db } from './db'
import { clearChat, lastMessage, messagesAfter, type ExtractTurn } from './db/chat'
import { clearMemories, dueFollowups, insertMemory, listMemories, markFollowed, memoryCounts, mergeMemory, setEmbedding, unembedded } from './db/memory'
import { getSetting, setSetting } from './db/settings'
import type { Embedder } from './embedder'
import type { LlmClient } from './llm/client'
import type { Logger } from './log/logger'

export const CURSOR_KEY = 'memory.cursor'
export const EXTRACT_TIMEOUT_MS = 45_000
/** 抽取失败以后多久再试 */
export const RETRY_MS = 10 * 60_000
/** 一次发给模型的对话最多多少字（多了分几次） */
export const CHUNK_CHARS = 4000
/** 一条消息最多带多少字 */
const LINE_MAX = 600

export interface MemoryServiceOptions {
  db: Db
  llm: Pick<LlmClient, 'chat'>
  embedder?: Embedder | null
  clock?: () => Date
  log?: Pick<Logger, 'info' | 'warn'>
}

/** 最近一次整理的情况（测试、证据用；没有文字） */
export interface ExtractInfo {
  ok: boolean
  messages: number
  chunks: number
  candidates: number
  inserted: number
  merged: number
  withFollow: number
  embedded: boolean
  reason?: string
}

export class MemoryService {
  private extracting: Promise<ExtractInfo | null> | null = null
  private retryAt = 0
  private generation = 0
  private cache: MemoryItem[] | null = null
  private clearedListeners: (() => void)[] = []
  private backfilling = false
  lastExtract: ExtractInfo | null = null
  /** 最近一次检索的情况（证据用：条数、最高分、用的是余弦还是二元组） */
  lastRetrieve: { n: number; top: number | null; by: 'cosine' | 'bigram' | null } | null = null

  constructor(private opts: MemoryServiceOptions) {}

  private now(): number {
    return (this.opts.clock ?? (() => new Date()))().getTime()
  }

  private get model(): string | null {
    return this.opts.embedder?.model ?? null
  }

  /** 删除全部记忆时要停下的（聊天正在回的那句、主动消息的队列） */
  onCleared(fn: () => void): void {
    this.clearedListeners.push(fn)
  }

  // —— 每 30 秒 ——

  /** 到时候了就整理一次（后台）；返回这次有没有开始整理 */
  tick(): boolean {
    void this.backfill()
    if (this.extracting) return false
    const now = this.now()
    if (now < this.retryAt) return false
    const last = lastMessage(this.opts.db)
    if (!last || now - last.at < IDLE_MS) return false
    if (last.id <= this.cursor()) return false
    this.extracting = this.extract().finally(() => {
      this.extracting = null
    })
    return true
  }

  /** 等正在进行的整理结束（测试、退出时用） */
  async idle(): Promise<void> {
    await this.extracting
  }

  cursor(): number {
    const v = getSetting<number>(this.opts.db, CURSOR_KEY)
    return typeof v === 'number' ? v : 0
  }

  /** 整理 cursor 之后的对话；不管停没停 10 分钟（tick 判断时机）。返回 null = 整理期间被删除了全部记忆 */
  async extract(): Promise<ExtractInfo | null> {
    const db = this.opts.db
    const gen = this.generation
    const turns = messagesAfter(db, this.cursor(), 400)
    const info: ExtractInfo = { ok: true, messages: turns.length, chunks: 0, candidates: 0, inserted: 0, merged: 0, withFollow: 0, embedded: false }
    if (!turns.length) return info
    for (const chunk of chunks(turns)) {
      const upto = chunk[chunk.length - 1].id
      if (!chunk.some((t) => t.role === 'user')) {
        if (gen === this.generation) setSetting(db, CURSOR_KEY, upto, this.now())
        continue
      }
      info.chunks++
      const nowMs = this.now()
      const r = await this.opts.llm.chat({
        purpose: 'memory',
        stream: false,
        timeoutMs: EXTRACT_TIMEOUT_MS,
        temperature: 0,
        messages: [
          { role: 'system', content: extractionPrompt(nowMs) },
          { role: 'user', content: dialogText(chunk) },
        ],
      })
      if (gen !== this.generation) return null
      const cands = r.ok ? parseExtraction(r.text, nowMs) : null
      if (!cands) {
        info.ok = false
        info.reason = r.ok ? 'bad_json' : `llm_${r.offline ?? 'failed'}`
        this.retryAt = this.now() + RETRY_MS
        this.opts.log?.warn('memory', '整理记忆失败，稍后再试', { reason: info.reason, messages: chunk.length })
        break
      }
      const vecs = cands.length ? await this.opts.embedder?.embed(cands.map((c) => c.content)) : null
      if (gen !== this.generation) return null
      if (vecs) info.embedded = true
      const applied = this.apply(cands, vecs ?? null, upto)
      info.candidates += cands.length
      info.inserted += applied.inserted
      info.merged += applied.merged
      info.withFollow += cands.filter((c) => c.followAt !== null).length
    }
    this.lastExtract = info
    this.opts.log?.info('memory', '整理了一次记忆', { ...info })
    return info
  }

  /** 合并去重后写库、cursor 前移（一个事务） */
  private apply(cands: MemoryCandidate[], vecs: Float32Array[] | null, upto: number): { inserted: number; merged: number } {
    const db = this.opts.db
    const model = this.model
    const at = this.now()
    let inserted = 0
    let merged = 0
    db.transaction(() => {
      const existing = listMemories(db, model)
      const actions = mergePlan(
        existing,
        cands.map((c, i) => ({ candidate: c, vec: vecs?.[i] ?? null })),
      )
      for (const a of actions) {
        const vec = a.vec && model ? { vec: a.vec, model } : null
        if (a.kind === 'insert') {
          insertMemory(db, a.candidate, vec, at)
          inserted++
        } else {
          mergeMemory(db, a.id, { content: a.candidate.content, type: a.candidate.type, importance: a.importance, followAt: a.followAt, resetFollow: a.resetFollow }, vec, at)
          merged++
        }
      }
      setSetting(db, CURSOR_KEY, upto, at)
    })
    this.cache = null
    return { inserted, merged }
  }

  /** 向量模型可用时，把还没向量化的补上（每次最多 32 条） */
  private async backfill(): Promise<void> {
    const emb = this.opts.embedder
    if (!emb || this.backfilling || emb.state() === 'no_model' || emb.state() === 'no_deps') return
    const todo = unembedded(this.opts.db, emb.model, 32)
    if (!todo.length) return
    this.backfilling = true
    const gen = this.generation
    try {
      const vecs = await emb.embed(todo.map((t) => t.content))
      if (!vecs || gen !== this.generation) return
      this.opts.db.transaction(() => todo.forEach((t, i) => setEmbedding(this.opts.db, t.id, vecs[i], emb.model)))
      this.cache = null
      this.opts.log?.info('memory', '补算了向量', { n: todo.length })
    } finally {
      this.backfilling = false
    }
  }

  // —— 检索 ——

  private items(): MemoryItem[] {
    if (!this.cache) this.cache = listMemories(this.opts.db, this.model)
    return this.cache
  }

  /** 和这句话相关的记忆（前 5 条，写成上下文里的几行，合计 ≤ 800 字）。给 ChatService.setMemoryProvider */
  async retrieve(query: string): Promise<string[]> {
    const items = this.items()
    if (!items.length) {
      this.lastRetrieve = { n: 0, top: null, by: null }
      return []
    }
    const anyVec = items.some((m) => m.vec)
    const vec = anyVec ? ((await this.opts.embedder?.embed([query]))?.[0] ?? null) : null
    const ranked = rankMemories({ text: query, vec }, this.items(), this.now())
    this.lastRetrieve = { n: ranked.length, top: ranked[0] ? Math.round(ranked[0].score * 1000) / 1000 : null, by: ranked[0]?.by ?? null }
    return memoryLines(ranked)
  }

  // —— 跟进（ProactiveService 用）——

  dueFollowups(nowMs = this.now()): { id: number; content: string; followAt: number }[] {
    return dueFollowups(this.opts.db, nowMs)
  }

  markFollowed(id: number, state: 'done' | 'skipped'): boolean {
    return markFollowed(this.opts.db, id, state, this.now())
  }

  // —— 状态与删除 ——

  status(): MemoryStatus {
    const c = memoryCounts(this.opts.db, this.model ?? '')
    return { ...c, embed: this.opts.embedder?.state() ?? 'down' }
  }

  /** 删除全部记忆和全部聊天记录；课表、任务、作息不动。返回删了几条 */
  clearAll(): { memories: number; messages: number } {
    this.generation++
    for (const fn of this.clearedListeners) {
      try {
        fn()
      } catch {
        // 停不下来也照样删
      }
    }
    const db = this.opts.db
    const r = db.transaction(() => {
      const memories = clearMemories(db)
      const messages = clearChat(db)
      setSetting(db, CURSOR_KEY, 0, this.now())
      return { memories, messages }
    })
    this.cache = null
    this.retryAt = 0
    this.lastExtract = null
    this.opts.log?.info('memory', '删除了全部记忆和聊天记录', r)
    return r
  }
}

/** 一段对话写成给模型看的文字：「用户：…」「伊蕾娜：…（这句执行了：add_task）」 */
export function dialogText(turns: readonly ExtractTurn[]): string {
  return turns
    .map((t) => {
      const who = t.role === 'user' ? '用户' : (PERSONAS[t.persona]?.name ?? '人物')
      const text = t.content.length > LINE_MAX ? t.content.slice(0, LINE_MAX - 1) + '…' : t.content
      const done = t.tools.length ? `（这句已经用工具录进日程：${t.tools.join('、')}）` : ''
      return `${who}：${text}${done}`
    })
    .join('\n')
}

/** 按字数切成几段（整条切，不拆开一句话） */
export function chunks(turns: readonly ExtractTurn[], max = CHUNK_CHARS): ExtractTurn[][] {
  const out: ExtractTurn[][] = []
  let cur: ExtractTurn[] = []
  let size = 0
  for (const t of turns) {
    const n = Math.min(t.content.length, LINE_MAX) + 8
    if (cur.length && size + n > max) {
      out.push(cur)
      cur = []
      size = 0
    }
    cur.push(t)
    size += n
  }
  if (cur.length) out.push(cur)
  return out
}
