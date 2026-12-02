/**
 * 聊天记录和摘要的读写（迁移 008）。只在本机，不上传（SPEC-0-3）。
 * 11 号「删除全部记忆」要连聊天记录一起清（开题 5.5），用 clearChat。
 */
import { toolNote, type CardStatus, type CardType, type ChatCardView, type ChatMessageView, type ChatStatus, type PersonaId, type ResultCardBody, type ToolName, type ToolRecord, type Turn } from '@shared/chat'
import type { ProactiveKind } from '@shared/proactive'
import type { Proposal } from '@shared/reschedule'
import type { Db } from './db'

interface MessageRow {
  id: number
  role: 'user' | 'assistant' | 'tool'
  content: string
  status: ChatStatus
  model: string | null
  created_at: number
  proactive?: ProactiveKind | null
}

const view = (r: MessageRow, cards: ChatCardView[] = []): ChatMessageView => ({
  id: r.id,
  role: r.role === 'user' ? 'user' : 'assistant',
  content: r.content,
  status: r.status,
  model: r.model,
  createdAt: r.created_at,
  cards,
  proactive: r.proactive ?? null,
})

export interface NewMessage {
  persona: PersonaId
  role: 'user' | 'assistant'
  content: string
  status?: ChatStatus
  model?: string | null
  /** 这句回复执行过的工具（10 号），存 tool_calls 列 */
  tools?: ToolRecord[]
  /** 人物先开口的消息（11 号）：哪一种、关联的提醒 / 记忆 id */
  proactive?: ProactiveKind
  refId?: number | null
  at: number
}

export function addMessage(db: Db, m: NewMessage): ChatMessageView {
  const r = db.run(
    'INSERT INTO chat_message (persona, role, content, status, model, tool_calls, proactive, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    m.persona,
    m.role,
    m.content,
    m.status ?? 'ok',
    m.model ?? null,
    m.tools?.length ? JSON.stringify(m.tools) : null,
    m.proactive ?? null,
    m.refId ?? null,
    m.at,
  )
  return view({ id: r.lastInsertRowid, role: m.role, content: m.content, status: m.status ?? 'ok', model: m.model ?? null, created_at: m.at, proactive: m.proactive ?? null })
}

// —— 卡片（迁移 009）——

interface CardRow {
  id: number
  message_id: number
  tool: ToolName
  type: CardType
  status: CardStatus
  body: string
  note: string | null
}

function cardView(r: CardRow): ChatCardView {
  const body = JSON.parse(r.body) as unknown
  const v: ChatCardView = { id: r.id, tool: r.tool, type: r.type, status: r.status }
  if (r.type === 'result') v.result = body as ResultCardBody
  else v.proposal = body as Proposal
  if (r.note) v.note = r.note
  return v
}

export interface NewCard {
  messageId: number
  tool: ToolName
  type: CardType
  status: CardStatus
  body: ResultCardBody | Proposal
  at: number
}

export function addCard(db: Db, c: NewCard): ChatCardView {
  const r = db.run(
    'INSERT INTO chat_card (message_id, tool, type, status, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    c.messageId,
    c.tool,
    c.type,
    c.status,
    JSON.stringify(c.body),
    c.at,
    c.at,
  )
  return getCard(db, r.lastInsertRowid)!
}

export function getCard(db: Db, id: number): ChatCardView | undefined {
  const r = db.get<CardRow>('SELECT * FROM chat_card WHERE id = ?', id)
  return r ? cardView(r) : undefined
}

/** 改卡片的状态（和方案、一句话）；返回新的样子 */
export function updateCard(db: Db, id: number, patch: { status: CardStatus; body?: ResultCardBody | Proposal; note?: string | null; at: number }): ChatCardView {
  db.run(
    'UPDATE chat_card SET status = ?, body = COALESCE(?, body), note = COALESCE(?, note), updated_at = ? WHERE id = ?',
    patch.status,
    patch.body ? JSON.stringify(patch.body) : null,
    patch.note ?? null,
    patch.at,
    id,
  )
  return getCard(db, id)!
}

function cardsOf(db: Db, messageIds: readonly number[]): Map<number, ChatCardView[]> {
  const out = new Map<number, ChatCardView[]>()
  if (!messageIds.length) return out
  const rows = db.all<CardRow>(`SELECT * FROM chat_card WHERE message_id IN (${messageIds.map(() => '?').join(',')}) ORDER BY id`, ...messageIds)
  for (const r of rows) {
    const list = out.get(r.message_id) ?? []
    list.push(cardView(r))
    out.set(r.message_id, list)
  }
  return out
}

/** 一条记录（带卡片） */
export function getMessage(db: Db, id: number): ChatMessageView | undefined {
  const r = db.get<MessageRow>('SELECT id, role, content, status, model, created_at, proactive FROM chat_message WHERE id = ?', id)
  return r ? view(r, cardsOf(db, [id]).get(id) ?? []) : undefined
}

/** 页面翻记录：比 before 早的最近 limit 条（不给 before 就是最新的），从早到晚。不含 tool */
export function listMessages(db: Db, persona: PersonaId, opts: { before?: number; limit?: number } = {}): ChatMessageView[] {
  const limit = Math.max(1, Math.min(200, opts.limit ?? 50))
  const rows = db.all<MessageRow>(
    `SELECT id, role, content, status, model, created_at, proactive FROM chat_message
     WHERE persona = ? AND role IN ('user', 'assistant') AND id < ?
     ORDER BY id DESC LIMIT ?`,
    persona,
    opts.before ?? Number.MAX_SAFE_INTEGER,
    limit,
  )
  const cards = cardsOf(db, rows.map((r) => r.id))
  return rows.reverse().map((r) => view(r, cards.get(r.id) ?? []))
}

/**
 * 进上下文的记录：id > afterId 的正常记录（status = ok 的用户和人物的话），从早到晚，最多 limit 条。
 * 离线回复、停止的回复不进上下文。
 */
export function contextTurns(db: Db, persona: PersonaId, afterId: number, limit = 400): Turn[] {
  const rows = db.all<{ id: number; role: 'user' | 'assistant'; content: string; tool_calls: string | null }>(
    `SELECT id, role, content, tool_calls FROM chat_message
     WHERE persona = ? AND id > ? AND status = 'ok' AND role IN ('user', 'assistant')
     ORDER BY id DESC LIMIT ?`,
    persona,
    afterId,
    limit,
  )
  return rows.reverse().map((r) => {
    const t: Turn = { id: r.id, role: r.role, content: r.content }
    if (r.tool_calls) {
      try {
        const records = JSON.parse(r.tool_calls) as ToolRecord[]
        if (Array.isArray(records) && records.length) t.note = toolNote(records)
      } catch {
        // 坏了就不带
      }
    }
    return t
  })
}

export interface Summary {
  uptoId: number
  content: string
  updatedAt: number
}

export function getSummary(db: Db, persona: PersonaId): Summary | null {
  const r = db.get<{ upto_id: number; content: string; updated_at: number }>('SELECT upto_id, content, updated_at FROM chat_summary WHERE persona = ?', persona)
  return r ? { uptoId: r.upto_id, content: r.content, updatedAt: r.updated_at } : null
}

export function setSummary(db: Db, persona: PersonaId, s: Summary): void {
  db.run(
    `INSERT INTO chat_summary (persona, upto_id, content, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (persona) DO UPDATE SET upto_id = excluded.upto_id, content = excluded.content, updated_at = excluded.updated_at`,
    persona,
    s.uptoId,
    s.content,
    s.updatedAt,
  )
}

export function countMessages(db: Db, persona?: PersonaId): number {
  const r = persona
    ? db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_message WHERE persona = ?', persona)
    : db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_message')
  return r?.n ?? 0
}

/** 清空聊天记录和摘要（11 号「删除全部记忆」用）；返回删了几条 */
export function clearChat(db: Db): number {
  return db.transaction(() => {
    const n = db.run('DELETE FROM chat_message').changes
    db.run('DELETE FROM chat_summary')
    return n
  })
}

// —— 给记忆抽取用（11 号）——

/** 一条要整理进记忆的聊天（所有人物的，只有正常的） */
export interface ExtractTurn {
  id: number
  persona: PersonaId
  role: 'user' | 'assistant'
  content: string
  /** 这句回复执行成功的工具（只要名字）：录进日程的事不用再记 */
  tools: string[]
  at: number
}

/** id > afterId 的正常聊天（所有人物），从早到晚，最多 limit 条 */
export function messagesAfter(db: Db, afterId: number, limit = 200): ExtractTurn[] {
  const rows = db.all<{ id: number; persona: PersonaId; role: 'user' | 'assistant'; content: string; tool_calls: string | null; created_at: number }>(
    `SELECT id, persona, role, content, tool_calls, created_at FROM chat_message
     WHERE id > ? AND status = 'ok' AND role IN ('user', 'assistant')
     ORDER BY id LIMIT ?`,
    afterId,
    limit,
  )
  return rows.map((r) => {
    let tools: string[] = []
    if (r.tool_calls) {
      try {
        const recs = JSON.parse(r.tool_calls) as ToolRecord[]
        if (Array.isArray(recs)) tools = recs.filter((x) => x.outcome === 'ok').map((x) => x.name)
      } catch {
        tools = []
      }
    }
    return { id: r.id, persona: r.persona, role: r.role, content: r.content, tools, at: r.created_at }
  })
}

/** 最后一条聊天（任何人物、任何状态）的时刻和 id；没有是 null */
export function lastMessage(db: Db): { id: number; at: number } | null {
  const r = db.get<{ id: number; at: number }>('SELECT id, created_at AS at FROM chat_message ORDER BY id DESC LIMIT 1')
  return r ?? null
}
