/**
 * 记忆的纯逻辑（11 号分支，开题 5.5）：抽取结果的解析和校验、合并去重、检索打分、写进上下文的样子。
 * 不引用 Node 或 electron，没有 Date.now()：「现在」都从参数进来（SPEC-0-2）。
 *
 * 检索打分 = 0.6 × 语义相似度 + 0.25 × 重要度 ÷ 5 + 0.15 × 0.98^距今天数（Generative Agents 的思路），取前 5 条。
 * 语义相似度：有向量时是余弦（bge-small-zh，已归一化，点积就是余弦）；没有向量时（模型没装、识别服务没起来）
 * 退回「字的二元组重合度」（Jaccard），这样功能照样能用（SPEC-0-4）。
 */
import { localMs, nowOf } from '../reminders'

export const MEMORY_TYPES = ['experience', 'preference', 'emotion', 'plan'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

export const MEMORY_TYPE_TEXT: Record<MemoryType, string> = { experience: '经历', preference: '偏好', emotion: '情绪', plan: '计划' }

/** 停多久算「一段对话停下了」 */
export const IDLE_MS = 10 * 60_000
/** 检索取前几条 */
export const TOP_K = 5
export const WEIGHTS = { similarity: 0.6, importance: 0.25, recency: 0.15 } as const
export const RECENCY_BASE = 0.98
/** 余弦 ≥ 这个值算同一件事，合并（用 evidence/memory/embed_calibration.json 标定） */
export const MERGE_COSINE = 0.85
/** 没有向量时，二元组重合度 ≥ 这个值算同一件事 */
export const MERGE_BIGRAM = 0.6
/** 一条记忆最多多少字 */
export const CONTENT_MAX = 80
/** 一次抽取最多收几条 */
export const EXTRACT_MAX = 10
/** 跟进时间最远多久以后 */
export const FOLLOW_MAX_DAYS = 180
export const DAY_MS = 86_400_000

/** 模型抽出来、校验过的一条 */
export interface MemoryCandidate {
  content: string
  type: MemoryType
  importance: number
  /** 跟进时刻（毫秒）；null = 不用跟进 */
  followAt: number | null
}

/** 检索、合并时看的一条已有记忆 */
export interface MemoryItem {
  id: number
  content: string
  type: MemoryType
  importance: number
  followAt: number | null
  updatedAt: number
  /** 已归一化的向量；null = 还没向量化 */
  vec: Float32Array | null
}

// —— 抽取结果的解析 ——

const p2 = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD HH:MM'（或只有日期，按 20:00）→ 当地时刻；不合法是 null */
export function parseLocalTime(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?\s*$/.exec(s)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const h = m[4] === undefined ? 20 : Number(m[4])
  const mi = m[5] === undefined ? 0 : Number(m[5])
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const date = `${y}-${p2(mo)}-${p2(d)}`
  const ms = localMs(date, h * 60 + mi)
  // 2 月 30 日这种会进位到别的日子：不收
  return nowOf(ms).date === date ? ms : null
}

/** 从模型的回复里拿出 JSON 数组（允许包在 ```json 里、前后有几句话） */
function jsonArray(raw: string): unknown[] | null {
  const tryParse = (s: string): unknown => {
    try {
      return JSON.parse(s)
    } catch {
      return undefined
    }
  }
  const direct = tryParse(raw.trim())
  if (Array.isArray(direct)) return direct
  if (direct && typeof direct === 'object' && Array.isArray((direct as { memories?: unknown }).memories)) return (direct as { memories: unknown[] }).memories
  const a = raw.indexOf('[')
  const b = raw.lastIndexOf(']')
  if (a >= 0 && b > a) {
    const inner = tryParse(raw.slice(a, b + 1))
    if (Array.isArray(inner)) return inner
  }
  return null
}

/**
 * 校验模型抽出来的条目：坏的丢掉；内容截到 80 字；重要度夹到 1–5；
 * 跟进时间必须晚于现在、不超过 180 天，否则当作没有。返回 null = 整个回复不是 JSON 数组（这次算失败，下次再试）。
 */
export function parseExtraction(raw: string, nowMs: number): MemoryCandidate[] | null {
  const arr = jsonArray(raw)
  if (!arr) return null
  const out: MemoryCandidate[] = []
  for (const x of arr) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const content = typeof o.content === 'string' ? o.content.replace(/\s+/g, ' ').trim() : ''
    if (!content) continue
    const type = MEMORY_TYPES.includes(o.type as MemoryType) ? (o.type as MemoryType) : 'experience'
    const imp = Math.round(Number(o.importance))
    const importance = Number.isFinite(imp) ? Math.min(5, Math.max(1, imp)) : 3
    let followAt = parseLocalTime(o.follow_at ?? o.followAt)
    if (followAt !== null && (followAt <= nowMs || followAt > nowMs + FOLLOW_MAX_DAYS * DAY_MS)) followAt = null
    out.push({ content: content.length > CONTENT_MAX ? content.slice(0, CONTENT_MAX - 1) + '…' : content, type, importance, followAt })
    if (out.length >= EXTRACT_MAX) break
  }
  return out
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 抽取请求（purpose 'memory'）的 system 提示 */
export function extractionPrompt(nowMs: number): string {
  const n = nowOf(nowMs)
  const wd = WEEK[new Date(nowMs).getDay()]
  const hh = `${p2(Math.floor(n.minute / 60))}:${p2(n.minute % 60)}`
  return [
    `你负责整理一段聊天里值得长期记住的事。现在是 ${n.date}（星期${wd}）${hh}。`,
    '只记用户自己说的关于他自己的事：经历（experience）、偏好（preference）、情绪（emotion）、计划（plan）。人物说的话、寒暄、已经由工具录进日程的任务和临时活动不用记；没有值得记的就输出 []。',
    '每条写成一句简短的话（不超过 40 字），用户视角、不写「用户」二字，相对日期换成具体日期，例如「12 月 10 日（周三）考研模拟考，有点紧张」。',
    '重要度 1–5：随口一提是 1–2，在意的事 3，考试、面试、生病、重要约定这类 4–5。',
    '带日期的计划要给跟进时间 follow_at（YYYY-MM-DD HH:MM）：说了具体几点 → 那之后 2 小时；只说了哪天 → 那天 20:00；没有日期 → null。',
    '只输出 JSON 数组，不要别的字：[{"content": "...", "type": "plan", "importance": 4, "follow_at": "2026-12-10 20:00"}]',
  ].join('\n')
}

// —— 相似度 ——

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

/** 去掉空白和标点，比文字是否相同用 */
export function plainText(s: string): string {
  return s.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
}

function bigrams(s: string): Set<string> {
  const t = plainText(s)
  const out = new Set<string>()
  if (t.length === 1) out.add(t)
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2))
  return out
}

/** 字的二元组 Jaccard 重合度（0–1）：没有向量时的退路 */
export function bigramSim(a: string, b: string): number {
  const A = bigrams(a)
  const B = bigrams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / (A.size + B.size - inter)
}

/** 两条之间的相似度：都有向量用余弦，否则用二元组 */
export function similarity(a: { content: string; vec: Float32Array | null }, b: { content: string; vec: Float32Array | null }): { value: number; by: 'cosine' | 'bigram' } {
  if (a.vec && b.vec) return { value: dot(a.vec, b.vec), by: 'cosine' }
  return { value: bigramSim(a.content, b.content), by: 'bigram' }
}

// —— 合并去重 ——

export type MergeAction =
  | { kind: 'insert'; candidate: MemoryCandidate; vec: Float32Array | null }
  | { kind: 'merge'; id: number; candidate: MemoryCandidate; vec: Float32Array | null; importance: number; followAt: number | null; resetFollow: boolean }

/**
 * 新条目和已有记忆（以及同一批里前面的条目）比：同一件事就合并，否则新增。
 * 合并：用新的说法和向量、重要度取大、有新的跟进时间就用新的（时间变了要重新跟进）。
 */
export function mergePlan(existing: readonly MemoryItem[], candidates: readonly { candidate: MemoryCandidate; vec: Float32Array | null }[]): MergeAction[] {
  const pool: (MemoryItem & { pending?: number })[] = existing.map((m) => ({ ...m }))
  const actions: MergeAction[] = []
  for (const { candidate, vec } of candidates) {
    const probe = { content: candidate.content, vec }
    let best: { item: (typeof pool)[number]; value: number } | null = null
    // 类型不同也可能是同一件事（情绪 / 经历常常混着说），所以不按类型分开比
    for (const item of pool) {
      const same = plainText(item.content) === plainText(candidate.content)
      const s = similarity(item, probe)
      const hit = same || s.value >= (s.by === 'cosine' ? MERGE_COSINE : MERGE_BIGRAM)
      const value = same ? 2 : s.value
      if (hit && (!best || value > best.value)) best = { item, value }
    }
    if (!best) {
      actions.push({ kind: 'insert', candidate, vec })
      pool.push({ id: -1 - actions.length, content: candidate.content, type: candidate.type, importance: candidate.importance, followAt: candidate.followAt, updatedAt: 0, vec, pending: actions.length - 1 })
      continue
    }
    const item = best.item
    const importance = Math.max(item.importance, candidate.importance)
    const followAt = candidate.followAt ?? item.followAt
    if (item.pending !== undefined) {
      // 和同一批里前面那条重复：并进那条要新增的
      const prev = actions[item.pending]
      if (prev.kind === 'insert') {
        prev.candidate = { ...candidate, importance, followAt }
        prev.vec = vec ?? prev.vec
      }
    } else {
      const resetFollow = candidate.followAt !== null && candidate.followAt !== item.followAt
      const i = actions.findIndex((a) => a.kind === 'merge' && a.id === item.id)
      const act: MergeAction = { kind: 'merge', id: item.id, candidate, vec: vec ?? item.vec, importance, followAt, resetFollow }
      if (i >= 0) actions[i] = act
      else actions.push(act)
    }
    item.content = candidate.content
    item.importance = importance
    item.followAt = followAt
    item.vec = vec ?? item.vec
  }
  return actions
}

// —— 检索 ——

export interface RankedMemory {
  item: MemoryItem
  score: number
  similarity: number
  by: 'cosine' | 'bigram'
}

/** 新近度 = 0.98^距今天数（按最后一次被说起算，天数可以是小数） */
export function recency(updatedAt: number, nowMs: number): number {
  const days = Math.max(0, (nowMs - updatedAt) / DAY_MS)
  return Math.pow(RECENCY_BASE, days)
}

/** 按综合得分取前 k 条（分数一样按 id 大的在前，结果稳定） */
export function rankMemories(query: { text: string; vec: Float32Array | null }, items: readonly MemoryItem[], nowMs: number, k = TOP_K): RankedMemory[] {
  const ranked = items.map((item) => {
    const s = similarity(item, { content: query.text, vec: query.vec })
    const score = WEIGHTS.similarity * s.value + (WEIGHTS.importance * item.importance) / 5 + WEIGHTS.recency * recency(item.updatedAt, nowMs)
    return { item, score, similarity: s.value, by: s.by }
  })
  ranked.sort((a, b) => b.score - a.score || b.item.id - a.item.id)
  return ranked.slice(0, k)
}

/** 写进上下文【相关记忆】的几行：「12-03 说：…」，合计不超过 maxChars（整行放不下就不放） */
export function memoryLines(ranked: readonly RankedMemory[], maxChars = 800): string[] {
  const out: string[] = []
  let used = 0
  for (const r of ranked) {
    const d = nowOf(r.item.updatedAt).date.slice(5)
    const line = `${d} 说：${r.item.content}`
    // context.ts 每行前面加「- 」、行间一个换行
    const size = line.length + 3
    if (used + size > maxChars) continue
    out.push(line)
    used += size
  }
  return out
}

// —— 向量的存取（小端 float32）——

export function vecFromBytes(bytes: Uint8Array): Float32Array {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Float32Array(copy.buffer)
}

export function vecToBytes(v: Float32Array): Uint8Array {
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
}

/** 页面看到的记忆状态（设置 → 人物；没有记忆清单，只有个数） */
export interface MemoryStatus {
  count: number
  /** 带跟进时间、还没跟进的 */
  pendingFollowups: number
  /** 向量模型：ready 能用；no_model 没下载；no_deps 缺依赖；down 识别服务没起来；unknown 还没查过 */
  embed: 'ready' | 'no_model' | 'no_deps' | 'down' | 'unknown'
  /** 还没向量化的条数 */
  unembedded: number
}

// —— SPEC-AI-3 的场景测试报告（app/main/memcheck.ts）——

/** 一件计划的结果 */
export interface PlanResult {
  id: string
  /** 抽出来了（记忆里认得出这件事） */
  extracted: boolean
  /** 跟进日期 = 事情那天 */
  followDateOk: boolean
  /** 跟进时刻（当地 'MM-DD HH:MM'），没有是 null */
  followAt: string | null
  /** 跟进时刻之前没被问 */
  notEarly: boolean
  /** 跟进时刻到了、用户在 → 这次 tick 就问到了 */
  onTime: boolean
  /** 一共被问了几次（应为 1） */
  followups: number
  pass: boolean
}

export interface MemcheckReport {
  startedAt: number
  ms: number
  model: string | null
  embed: string
  extract: { memories: number; withFollow: number; offline: boolean }
  plans: PlanResult[]
  greetings: number
  deletion: {
    lateExtracted: boolean
    memoriesDeleted: number
    messagesDeleted: number
    followupsAfter: number
    requestsAfter: number
    /** 删除以后发给模型的请求里，计划关键词出现几次 */
    keyHitsInRequests: number
    /** 删除以后人物的回复里，计划关键词出现几次 */
    keyHitsInReplies: number
    pass: boolean
  }
  pass: boolean
}


/** 设置 → 人物 看到的 */
export interface PersonaInfo {
  id: 'elaina' | 'teacher'
  name: string
  /** 一句话介绍 */
  intro: string
}

export interface PersonaView {
  current: 'elaina' | 'teacher'
  list: PersonaInfo[]
  memory: MemoryStatus
  /** 开发版才有「记忆测试（真模型）」 */
  memcheckTest: boolean
}
