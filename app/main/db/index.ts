/**
 * 数据库入口：打开库文件并迁移到最新版。
 * 迁移文件由 Vite 在构建时读成文本打进包里（import.meta.glob），运行时不用再去找 .sql 文件。
 */
import { openDb, type Db } from './db'
import { migrate, parseMigrations, type MigrateResult, type Migration } from './migrate'

const files = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const MIGRATIONS: Migration[] = parseMigrations(files)

export function openAndMigrate(file: string): { db: Db; result: MigrateResult } {
  const db = openDb(file)
  try {
    return { db, result: migrate(db, MIGRATIONS) }
  } catch (e) {
    db.close()
    throw e
  }
}

export type { Db, SqlParam, Row } from './db'
export { openDb } from './db'
export { migrate, parseMigrations } from './migrate'
export type { Migration, MigrateResult } from './migrate'
