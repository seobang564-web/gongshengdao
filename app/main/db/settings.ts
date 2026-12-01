/**
 * 设置的读写（settings 表）：值存成 JSON 文本，所以数字、布尔、对象都能放。
 * 密钥不走这里（见 001_init.sql 的说明）。
 */
import type { Db } from './db'

export function getSetting<T = unknown>(db: Db, key: string): T | undefined {
  const row = db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)
  return row ? (JSON.parse(row.value) as T) : undefined
}

export function setSetting(db: Db, key: string, value: unknown, now = Date.now()): void {
  const json = JSON.stringify(value)
  // undefined、函数这类 JSON 表示不了的值，stringify 会返回 undefined
  if (json === undefined) throw new Error(`设置 ${key} 的值没法存成 JSON`)
  db.run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    json,
    now,
  )
}

export function deleteSetting(db: Db, key: string): void {
  db.run('DELETE FROM settings WHERE key = ?', key)
}
