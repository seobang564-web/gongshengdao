/**
 * 聊天记录和摘要的读写（迁移 008）。只在本机，不上传（SPEC-0-3）。
 * 11 号「删除全部记忆」要连聊天记录一起清（开题 5.5），用 clearChat。
 */
import type { ChatMessageView, ChatStatus, PersonaId } from '@shared/chat'
import type { Turn } from '@shared/chat'
import type { Db } from './db'

interface MessageRow {
  id: number
  role: 'user' | 'assistant' | 'tool'
  content: string
  status: ChatStatus
  model: string | null
  created_at: number
}

const view = (r: MessageRow): ChatMessageView => ({
  id: r.id,
  role: r.role === 'user' ? 'user' : 'assistant',
  content: r.content,
  status: r.status,
  model: r.model,
  createdAt: r.created_at,
})

export interface NewMessage {
  persona: PersonaId
  role: 'user' | 'assistant'
  content: string
  status?: ChatStatus
  model?: string | null
  at: number
}

export function addMessage(db: Db, m: NewMessage): ChatMessageView {
  const r = db.run(
    'INSERT INTO chat_message (persona, role, content, status, model, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    m.persona,
    m.role,
    m.content,
    m.status ?? 'ok',
    m.model ?? null,
    m.at,
  )
  return view({ id: r.lastInsertRowid, role: m.role, content: m.content, status: m.status ?? 'ok', model: m.model ?? null, created_at: m.at })
}

/** 页面翻记录：比 before 早的最近 limit 条（不给 before 就是最新的），从早到晚。不含 tool */
export function listMessages(db: Db, persona: PersonaId, opts: { before?: number; limit?: number } = {}): ChatMessageView[] {
  const limit = Math.max(1, Math.min(200, opts.limit ?? 50))
  const rows = db.all<MessageRow>(
    `SELECT id, role, content, status, model, created_at FROM chat_message
     WHERE persona = ? AND role IN ('user', 'assistant') AND id < ?
     ORDER BY id DESC LIMIT ?`,
    persona,
    opts.before ?? Number.MAX_SAFE_INTEGER,
    limit,
  )
  return rows.reverse().map(view)
}

/**
 * 进上下文的记录：id > afterId 的正常记录（status = ok 的用户和人物的话），从早到晚，最多 limit 条。
 * 离线回复、停止的回复不进上下文。
 */
export function contextTurns(db: Db, persona: PersonaId, afterId: number, limit = 400): Turn[] {
  const rows = db.all<{ id: number; role: 'user' | 'assistant'; content: string }>(
    `SELECT id, role, content FROM chat_message
     WHERE persona = ? AND id > ? AND status = 'ok' AND role IN ('user', 'assistant')
     ORDER BY id DESC LIMIT ?`,
    persona,
    afterId,
    limit,
  )
  return rows.reverse()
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
