/**
 * 记忆表的读写（迁移 010，11 号分支）。只在本机（SPEC-0-3）。
 * 「删除全部记忆」由 MemoryService.clearAll 调 clearMemories + clearChat，放在一个事务里。
 */
import { vecFromBytes, vecToBytes, type MemoryCandidate, type MemoryItem, type MemoryType } from '@shared/memory'
import type { Db } from './db'

interface MemoryRow {
  id: number
  content: string
  type: MemoryType
  importance: number
  follow_at: number | null
  updated_at: number
  embedding: Uint8Array | null
  embed_model: string | null
}

const COLS = 'id, content, type, importance, follow_at, updated_at, embedding, embed_model'

function item(r: MemoryRow, model: string | null): MemoryItem {
  // 别的模型算的向量和现在的不能比：当作没有
  const vec = r.embedding && (model === null || r.embed_model === model) ? vecFromBytes(r.embedding) : null
  return { id: r.id, content: r.content, type: r.type, importance: r.importance, followAt: r.follow_at, updatedAt: r.updated_at, vec }
}

/** 全部记忆（检索、合并用）；model 给了就只认这个模型算的向量 */
export function listMemories(db: Db, model: string | null = null): MemoryItem[] {
  return db.all<MemoryRow>(`SELECT ${COLS} FROM memory ORDER BY id`).map((r) => item(r, model))
}

export function getMemory(db: Db, id: number, model: string | null = null): MemoryItem | undefined {
  const r = db.get<MemoryRow>(`SELECT ${COLS} FROM memory WHERE id = ?`, id)
  return r ? item(r, model) : undefined
}

export function insertMemory(db: Db, c: MemoryCandidate, vec: { vec: Float32Array; model: string } | null, at: number): number {
  return db.run(
    `INSERT INTO memory (content, type, importance, follow_at, embedding, embed_model, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    c.content,
    c.type,
    c.importance,
    c.followAt,
    vec ? vecToBytes(vec.vec) : null,
    vec ? vec.model : null,
    at,
    at,
  ).lastInsertRowid
}

/** 合并：新的说法、重要度、跟进时间；resetFollow = 跟进时间变了，要重新跟进 */
export function mergeMemory(
  db: Db,
  id: number,
  m: { content: string; type: MemoryType; importance: number; followAt: number | null; resetFollow: boolean },
  vec: { vec: Float32Array; model: string } | null,
  at: number,
): void {
  db.run(
    `UPDATE memory SET content = ?, type = ?, importance = ?, follow_at = ?, mentions = mentions + 1, updated_at = ?,
       followed_at = CASE WHEN ? THEN NULL ELSE followed_at END,
       follow_state = CASE WHEN ? THEN NULL ELSE follow_state END
     WHERE id = ?`,
    m.content,
    m.type,
    m.importance,
    m.followAt,
    at,
    m.resetFollow ? 1 : 0,
    m.resetFollow ? 1 : 0,
    id,
  )
  if (vec) setEmbedding(db, id, vec.vec, vec.model)
}

export function setEmbedding(db: Db, id: number, vec: Float32Array, model: string): void {
  db.run('UPDATE memory SET embedding = ?, embed_model = ? WHERE id = ?', vecToBytes(vec), model, id)
}

/** 还没向量化（或是别的模型算的）的 */
export function unembedded(db: Db, model: string, limit = 32): { id: number; content: string }[] {
  return db.all<{ id: number; content: string }>(
    'SELECT id, content FROM memory WHERE embedding IS NULL OR embed_model IS NOT ? ORDER BY id LIMIT ?',
    model,
    limit,
  )
}

/** 跟进时间到了、还没处理的，从早到晚 */
export function dueFollowups(db: Db, nowMs: number): { id: number; content: string; followAt: number }[] {
  return db.all<{ id: number; content: string; followAt: number }>(
    `SELECT id, content, follow_at AS followAt FROM memory
     WHERE follow_at IS NOT NULL AND followed_at IS NULL AND follow_at <= ?
     ORDER BY follow_at, id`,
    nowMs,
  )
}

/** 跟进处理过了（问了 / 跳过），只问一次 */
export function markFollowed(db: Db, id: number, state: 'done' | 'skipped', at: number): boolean {
  return db.run('UPDATE memory SET followed_at = ?, follow_state = ? WHERE id = ? AND followed_at IS NULL', at, state, id).changes > 0
}

export function memoryCounts(db: Db, model: string): { count: number; pendingFollowups: number; unembedded: number } {
  const r = db.get<{ count: number; pending: number; plain: number }>(
    `SELECT COUNT(*) AS count,
            COALESCE(SUM(CASE WHEN follow_at IS NOT NULL AND followed_at IS NULL THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN embedding IS NULL OR embed_model IS NOT ? THEN 1 ELSE 0 END), 0) AS plain
     FROM memory`,
    model,
  )
  return { count: r?.count ?? 0, pendingFollowups: r?.pending ?? 0, unembedded: r?.plain ?? 0 }
}

/** 删掉全部记忆；返回删了几条（聊天记录由调用方一起 clearChat） */
export function clearMemories(db: Db): number {
  return db.run('DELETE FROM memory').changes
}
