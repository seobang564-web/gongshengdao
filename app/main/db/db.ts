/**
 * SQLite 访问层：全项目只有这里直接碰 node:sqlite，别处都用 Db 接口。
 * 这样以后要换实现（比如 better-sqlite3），只改这一个文件。
 *
 * 用 Node 自带的 node:sqlite 而不是 better-sqlite3：不用按 Electron 版本编译原生模块，
 * 测试（系统 Node）和应用（Electron 里的 Node）用的是同一份代码，Windows 打包也少一道风险。
 *
 * 这个文件不引用 electron，测试里可以直接用（文件路径传 ':memory:' 就是内存库）。
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export type SqlParam = SQLInputValue
export type Row = Record<string, unknown>

export interface Db {
  /** 执行一段 SQL（可以多条语句），不带参数、不要结果 */
  exec(sql: string): void
  /** 执行一条带参数的写语句 */
  run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number }
  /** 查一行；没有就是 undefined */
  get<T = Row>(sql: string, ...params: SqlParam[]): T | undefined
  /** 查多行 */
  all<T = Row>(sql: string, ...params: SqlParam[]): T[]
  /** 把 fn 里的操作包成一个事务：fn 抛错就全部回滚，再把错原样抛出去 */
  transaction<T>(fn: () => T): T
  /**
   * 试算：在一个保存点里执行 fn，不管成功还是抛错都回滚，库里什么也不留（6 号分支「生成方案不写库」）。
   * fn 里可以照常写库、调 transaction（并进这个保存点）；返回 fn 的结果。在别的事务里调也安全。
   */
  peek<T>(fn: () => T): T
  /** 迁移版本号（PRAGMA user_version） */
  version(): number
  close(): void
}

export function openDb(file: string): Db {
  const raw = new DatabaseSync(file)
  // 外键默认是关的，必须每次连接都打开
  raw.exec('PRAGMA foreign_keys = ON')
  // WAL：读写互不阻塞，异常退出不容易坏库；内存库不支持，跳过
  if (file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL')

  let depth = 0
  let seq = 0
  const db: Db = {
    exec: (sql) => raw.exec(sql),
    run(sql, ...params) {
      const r = raw.prepare(sql).run(...params)
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) }
    },
    get<T>(sql: string, ...params: SqlParam[]) {
      return raw.prepare(sql).get(...params) as T | undefined
    },
    all<T>(sql: string, ...params: SqlParam[]) {
      return raw.prepare(sql).all(...params) as T[]
    },
    transaction(fn) {
      // 事务里再开事务：并进外层那个，外层失败时一起回滚
      if (depth > 0) return fn()
      raw.exec('BEGIN IMMEDIATE')
      depth++
      try {
        const result = fn()
        raw.exec('COMMIT')
        return result
      } catch (e) {
        raw.exec('ROLLBACK')
        throw e
      } finally {
        depth--
      }
    },
    peek(fn) {
      const name = `peek_${++seq}`
      raw.exec(`SAVEPOINT ${name}`)
      depth++
      try {
        return fn()
      } finally {
        depth--
        raw.exec(`ROLLBACK TO ${name}`)
        raw.exec(`RELEASE ${name}`)
      }
    },
    version() {
      const row = raw.prepare('PRAGMA user_version').get() as { user_version: number }
      return Number(row.user_version)
    },
    close: () => raw.close(),
  }
  return db
}
