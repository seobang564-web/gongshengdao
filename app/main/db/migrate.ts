/**
 * 数据库迁移：按编号从小到大执行 migrations/ 里的 SQL 文件，执行到第几个记在 PRAGMA user_version 里。
 *
 * 规则
 * - 文件名 <三位编号>_<说明>.sql，编号从 001 开始连续，不能跳号、不能重号。
 * - 已经合并进 main 的迁移文件不能再改内容（别人的库已经跑过了）；要改表就加一个新编号的文件。
 * - 每个迁移一个事务：中途出错整个回滚，版本号不动，修好以后重新启动会再跑一遍。
 * - 迁移文件里不要自己写 BEGIN / COMMIT。
 * - 库的版本比程序认识的还新（装了旧版程序）：直接报错，不动数据。
 */
import type { Db } from './db'

export interface Migration {
  version: number
  name: string
  sql: string
}

export interface MigrateResult {
  from: number
  to: number
  /** 这次执行了哪些迁移（文件名，不带扩展名） */
  applied: string[]
}

const FILE_PATTERN = /(\d{3})_([^/\\]+)\.sql$/

/** 把「路径 → SQL 文本」整理成按编号排好序的迁移表，顺便检查编号 */
export function parseMigrations(files: Record<string, string>): Migration[] {
  const list: Migration[] = []
  for (const [path, sql] of Object.entries(files)) {
    const m = FILE_PATTERN.exec(path)
    if (!m) throw new Error(`迁移文件名不合规则（应为 001_说明.sql）：${path}`)
    list.push({ version: Number(m[1]), name: `${m[1]}_${m[2]}`, sql })
  }
  list.sort((a, b) => a.version - b.version)
  list.forEach((mig, i) => {
    if (mig.version !== i + 1) {
      throw new Error(`迁移编号必须从 001 开始连续：第 ${i + 1} 个文件是 ${mig.name}`)
    }
  })
  return list
}

export function migrate(db: Db, migrations: Migration[]): MigrateResult {
  const from = db.version()
  const latest = migrations.length
  if (from > latest) {
    throw new Error(
      `数据库版本（${from}）比程序认识的最新版本（${latest}）还新，可能是装了旧版程序。为了不弄坏数据，已停止。`,
    )
  }
  const applied: string[] = []
  for (const mig of migrations.slice(from)) {
    try {
      db.transaction(() => {
        db.exec(mig.sql)
        // PRAGMA 不能带参数；version 是我们自己从文件名解析出来的整数，可以直接拼
        db.exec(`PRAGMA user_version = ${mig.version}`)
      })
    } catch (e) {
      throw new Error(`迁移 ${mig.name} 执行失败，已回滚：${e instanceof Error ? e.message : e}`, {
        cause: e,
      })
    }
    applied.push(mig.name)
  }
  return { from, to: db.version(), applied }
}
