/** 数据库：迁移（全新库、重复执行、顺序、失败回滚、版本过新）、事务、设置读写。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openAndMigrate, openDb, parseMigrations, type Db } from '../app/main/db'
import { deleteSetting, getSetting, setSetting } from '../app/main/db/settings'

const open: Db[] = []
const dirs: string[] = []
function memory(): Db {
  const db = openDb(':memory:')
  open.push(db)
  return db
}
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gsd-db-test-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const db of open.splice(0)) {
    try {
      db.close()
    } catch {
      // 测试里已经关过了
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const tables = (db: Db) =>
  db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).map((r) => r.name)

describe('迁移', () => {
  it('仓库里的迁移文件编号连续，从 001 开始', () => {
    expect(MIGRATIONS.length).toBeGreaterThan(0)
    expect(MIGRATIONS.map((m) => m.version)).toEqual(MIGRATIONS.map((_, i) => i + 1))
    expect(MIGRATIONS[0].name).toBe('001_init')
  })

  it('全新的库：迁移到最新版，settings 表建好了', () => {
    const db = memory()
    const result = migrate(db, MIGRATIONS)
    expect(result).toEqual({ from: 0, to: MIGRATIONS.length, applied: MIGRATIONS.map((m) => m.name) })
    expect(db.version()).toBe(MIGRATIONS.length)
    expect(tables(db)).toContain('settings')
  })

  it('再跑一遍什么都不做', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    expect(migrate(db, MIGRATIONS)).toEqual({ from: MIGRATIONS.length, to: MIGRATIONS.length, applied: [] })
  })

  it('只执行还没跑过的，按编号顺序', () => {
    const db = memory()
    const all = parseMigrations({
      './migrations/002_b.sql': 'CREATE TABLE b (id INTEGER PRIMARY KEY, a_id INTEGER REFERENCES a (id))',
      './migrations/001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY)',
      './migrations/003_c.sql': 'ALTER TABLE a ADD COLUMN note TEXT',
    })
    expect(all.map((m) => m.name)).toEqual(['001_a', '002_b', '003_c'])
    expect(migrate(db, all.slice(0, 1)).applied).toEqual(['001_a'])
    expect(migrate(db, all).applied).toEqual(['002_b', '003_c'])
    expect(db.version()).toBe(3)
  })

  it('中途出错：这个迁移整个回滚，版本号停在上一个', () => {
    const db = memory()
    const all = parseMigrations({
      '001_a.sql': 'CREATE TABLE a (id INTEGER PRIMARY KEY)',
      '002_bad.sql': 'CREATE TABLE b (id INTEGER PRIMARY KEY); INSERT INTO nope VALUES (1)',
    })
    expect(() => migrate(db, all)).toThrow(/002_bad 执行失败，已回滚/)
    expect(db.version()).toBe(1)
    expect(tables(db)).toEqual(['a'])
  })

  it('库比程序新：报错，不动数据', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
    expect(() => migrate(db, MIGRATIONS)).toThrow(/比程序认识的最新版本/)
    expect(tables(db)).toContain('settings')
  })

  it.each([
    ['跳号', { '001_a.sql': '', '003_c.sql': '' }],
    ['重号', { 'x/001_a.sql': '', 'y/001_b.sql': '' }],
    ['不从 001 开始', { '002_a.sql': '' }],
  ])('编号不合规则就拒绝：%s', (_name, files) => {
    expect(() => parseMigrations(files)).toThrow(/连续/)
  })

  it('文件名不合规则就拒绝', () => {
    expect(() => parseMigrations({ 'init.sql': '' })).toThrow(/文件名不合规则/)
  })

  it('落到磁盘上：关掉再打开，版本和数据都在', () => {
    const file = join(tempDir(), 'test.db')
    const first = openAndMigrate(file)
    expect(first.result.applied).toHaveLength(MIGRATIONS.length)
    setSetting(first.db, 'probe', { n: 1 })
    first.db.close()

    const second = openAndMigrate(file)
    open.push(second.db)
    expect(second.result.applied).toEqual([])
    expect(getSetting(second.db, 'probe')).toEqual({ n: 1 })
    expect(second.db.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal')
  })
})

describe('事务', () => {
  it('里面抛错就全部回滚，错误原样抛出', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    const boom = new Error('boom')
    expect(() =>
      db.transaction(() => {
        setSetting(db, 'a', 1)
        throw boom
      }),
    ).toThrow(boom)
    expect(getSetting(db, 'a')).toBeUndefined()
  })

  it('嵌套的事务并进外层：外层失败，内层写的也回滚', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    expect(() =>
      db.transaction(() => {
        db.transaction(() => setSetting(db, 'inner', 1))
        throw new Error('外层失败')
      }),
    ).toThrow('外层失败')
    expect(getSetting(db, 'inner')).toBeUndefined()
  })

  it('外键是开着的', () => {
    const db = memory()
    db.exec('CREATE TABLE a (id INTEGER PRIMARY KEY); CREATE TABLE b (a_id INTEGER NOT NULL REFERENCES a (id))')
    expect(() => db.run('INSERT INTO b (a_id) VALUES (?)', 99)).toThrow(/FOREIGN KEY/i)
  })
})

describe('设置', () => {
  it('各种 JSON 值写进去再读出来一样', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    const values = [42, '中文', true, null, [1, 2], { a: { b: '深' } }]
    values.forEach((v, i) => setSetting(db, `k${i}`, v))
    values.forEach((v, i) => expect(getSetting(db, `k${i}`)).toEqual(v))
  })

  it('没设过的是 undefined；再写一次是覆盖；可以删除', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    expect(getSetting(db, 'theme')).toBeUndefined()
    setSetting(db, 'theme', 'light', 1000)
    setSetting(db, 'theme', 'dark', 2000)
    expect(getSetting(db, 'theme')).toBe('dark')
    expect(db.all('SELECT * FROM settings')).toEqual([{ key: 'theme', value: '"dark"', updated_at: 2000 }])
    deleteSetting(db, 'theme')
    expect(getSetting(db, 'theme')).toBeUndefined()
  })

  it('存不成 JSON 的值直接报错', () => {
    const db = memory()
    migrate(db, MIGRATIONS)
    expect(() => setSetting(db, 'bad', undefined)).toThrow(/没法存成 JSON/)
  })
})
