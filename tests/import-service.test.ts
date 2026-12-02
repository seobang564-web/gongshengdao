/**
 * 课表导入的主进程服务（8 号分支）：用假的识别函数测会话、临时文件、错误码、AI 核验的开关和同意、保存后重排。
 * SPEC-0-4：识别服务起不来 / 缺依赖时导入只返回错误码，课表、待办照常读写。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import { getDay, listCourses, saveCourse, setTerm } from '../app/main/db/timetable'
import { listTasks, saveTask } from '../app/main/db/schedule'
import { OcrServiceError } from '../app/main/ocr-bridge'
import { ImportService, SESSION_TTL_MS, type RecognizeFn } from '../app/main/timetable-import'
import { toCourseInputs, type Recognition } from '@shared/timetable-import'
import { writeEvidence } from './helpers/evidence'

const FIX = join(__dirname, 'fixtures', 'timetable-import')
const GRID = join(FIX, 'grid.png')
const gridRec = (): Recognition => JSON.parse(readFileSync(join(FIX, 'grid.rec.json'), 'utf8'))

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

function setup(recognize: RecognizeFn = async ({ workDir }) => {
  writeFileSync(join(workDir, 'normalized.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  return { ...gridRec(), image: { ...gridRec().image, file: 'normalized.jpg' } }
}) {
  const db: Db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  setTerm(db, { date: '2026-09-07', week: 1 })
  db.run('INSERT OR REPLACE INTO period_config (period, start_time, end_time) VALUES (11, ?, ?), (12, ?, ?)', '20:40', '21:25', '21:30', '22:15')
  const dir = mkdtempSync(join(tmpdir(), 'gsd-import-'))
  let replans = 0
  let clock = 1_000_000
  const svc = new ImportService({ db, dir, recognize, afterSave: () => replans++, now: () => clock })
  cleanup.push(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, dir, svc, replans: () => replans, tick: (ms: number) => (clock += ms) }
}

describe('识别 → 草稿', () => {
  it('成功：给草稿、校正后的图（data URL）、会话 id；AI 核验默认关', async () => {
    const { svc, dir } = setup()
    const v = await svc.recognize({ path: GRID })
    expect(v.ok).toBe(true)
    if (!v.ok) return
    expect(v.method).toBe('grid')
    expect(v.drafts.length).toBeGreaterThan(10)
    expect(v.imageUrl).toMatch(/^data:image\/jpeg;base64,/)
    expect(v.ai).toEqual({ state: 'off' })
    expect(readdirSync(dir)).toEqual([v.sessionId])
    svc.discard(v.sessionId)
    expect(readdirSync(dir)).toEqual([])
  })

  it('粘贴的图片：写进这次的临时目录再识别，取消后删掉', async () => {
    let seen = ''
    const { svc, dir } = setup(async ({ path }) => {
      seen = path
      return gridRec()
    })
    const v = await svc.recognize({ bytes: new Uint8Array(readFileSync(GRID)), type: 'image/png' })
    expect(v.ok).toBe(true)
    expect(seen.startsWith(dir)).toBe(true)
    expect(existsSync(seen)).toBe(true)
    if (v.ok) svc.discard(v.sessionId)
    expect(existsSync(seen)).toBe(false)
  })

  it('图片不对：不存在、不是图片类型、粘贴的格式不支持 → bad_image，不留临时目录', async () => {
    const { svc, dir } = setup()
    expect(await svc.recognize({ path: join(FIX, 'nope.png') })).toMatchObject({ ok: false, code: 'bad_image' })
    expect(await svc.recognize({ path: join(FIX, 'grid.truth.json') })).toMatchObject({ ok: false, code: 'bad_image' })
    expect(await svc.recognize({ bytes: new Uint8Array([1, 2]), type: 'image/gif' })).toMatchObject({ ok: false, code: 'bad_image' })
    expect(readdirSync(dir)).toEqual([])
  })

  it('一小时没动的会话过期，下次导入时删掉；启动时清掉上次留下的', async () => {
    const { svc, dir, tick } = setup()
    const a = await svc.recognize({ path: GRID })
    tick(SESSION_TTL_MS + 1)
    const b = await svc.recognize({ path: GRID })
    expect(readdirSync(dir)).toEqual([b.ok && b.sessionId])
    mkdirSync(join(dir, 'leftover'))
    svc.cleanupAll()
    expect(readdirSync(dir)).toEqual([])
    expect(a.ok).toBe(true)
  })
})

describe('SPEC-0-4：识别服务不可用时课表、待办照常', () => {
  it('缺依赖 / 服务没起来 / 识别出错 → 返回错误码，不抛；课表和待办照常读写', async () => {
    const cases: [RecognizeFn, string][] = [
      [async () => Promise.reject(new OcrServiceError('internal', 'DepsMissingError: deps_missing: 没装课表识别的依赖')), 'deps_missing'],
      [async () => Promise.reject(new Error('识别服务没有运行：找不到 python3')), 'service_down'],
      [async () => Promise.reject(new OcrServiceError('internal', 'UnidentifiedImageError: cannot identify image file')), 'bad_image'],
      [async () => Promise.reject(new OcrServiceError('internal', 'RuntimeError: 别的问题')), 'failed'],
    ]
    const out: { code: string; got: string }[] = []
    for (const [fn, code] of cases) {
      const { svc, db, dir } = setup(fn)
      const v = await svc.recognize({ path: GRID })
      expect(v).toMatchObject({ ok: false, code })
      out.push({ code, got: v.ok ? 'ok' : v.code })
      expect(readdirSync(dir)).toEqual([])
      // 课表、待办照常
      saveCourse(db, { name: '高数', teacher: '', slots: [{ weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '1-16周', room: '' }] })
      expect(getDay(db, '2026-09-07').courses.map((c) => c.name)).toEqual(['高数'])
      saveTask(db, { title: '实验报告', kind: 'homework', estimateMin: 60, deadline: { date: '2026-09-20', time: '23:59' } })
      expect(listTasks(db)).toHaveLength(1)
    }
    writeEvidence('spec_0_4_import.json', { rule: '识别服务不可用时导入只报错误码，课表、待办照常读写', cases: out, pass: true })
  })
})

describe('AI 核验：默认关；要先同意；没接上 / 失败都不影响本地结果', () => {
  const aiJson = JSON.stringify({ courses: [{ name: '只有 AI 认出的课', teacher: '', weekday: 7, startPeriod: 11, endPeriod: 12, weeks: '1-16周', room: '' }] })

  it('没同意不让打开；同意后打开，没接上 AI → unavailable', async () => {
    const { svc } = setup()
    expect(() => svc.setConfig({ aiCheck: true })).toThrow(/同意/)
    expect(svc.getConfig()).toEqual({ aiCheck: false, aiConsentAt: null })
    svc.setConfig({ aiCheck: true, aiConsentAt: 123 })
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.ai).toEqual({ state: 'unavailable' })
    // 关掉：同意记录保留
    expect(svc.setConfig({ aiCheck: false })).toEqual({ aiCheck: false, aiConsentAt: 123 })
  })

  it('接上 AI：结果对比进草稿（AI 独有的加进来）；关着的时候不调用', async () => {
    const { svc } = setup()
    let calls = 0
    svc.setVlm(async () => {
      calls++
      return aiJson
    })
    const off = await svc.recognize({ path: GRID })
    expect(off.ok && off.ai.state).toBe('off')
    expect(calls).toBe(0)
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    const v = await svc.recognize({ path: GRID })
    expect(calls).toBe(1)
    if (!v.ok) throw new Error('应该成功')
    expect(v.ai).toEqual({ state: 'done' })
    expect(v.drafts.find((d) => d.name === '只有 AI 认出的课')?.ai?.status).toBe('ai_only')
    expect(v.drafts.filter((d) => d.ai?.status === 'local_only').length).toBeGreaterThan(5)
  })

  it('AI 出错、输出不合格 → failed，本地结果照样给', async () => {
    const { svc } = setup()
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    svc.setVlm(async () => {
      throw new Error('没网')
    })
    const a = await svc.recognize({ path: GRID })
    expect(a.ok && a.ai).toEqual({ state: 'failed', message: '没网' })
    expect(a.ok && a.drafts.length).toBeGreaterThan(10)
    svc.setVlm(async () => '我看不清这张图')
    const b = await svc.recognize({ path: GRID })
    expect(b.ok && b.ai.state).toBe('failed')
  })

  it('本地和聚类都失败时，用 AI 的结果（method = vlm）', async () => {
    const empty: Recognition = { ...gridRec(), method: 'cluster', cells: [], blocks: [], cards: [] }
    const { svc } = setup(async () => empty)
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    svc.setVlm(async () => aiJson)
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.method).toBe('vlm')
    expect(v.ok && v.drafts.map((d) => d.name)).toEqual(['只有 AI 认出的课'])
  })
})

describe('保存', () => {
  it('写库、重排一次、删掉这次的临时目录', async () => {
    const { svc, db, dir, replans } = setup()
    const v = await svc.recognize({ path: GRID })
    if (!v.ok) throw new Error('应该成功')
    const preview = svc.preview(toCourseInputs(v.drafts), 'replace')
    expect(listCourses(db)).toHaveLength(0)
    const s = svc.save(v.sessionId, toCourseInputs(v.drafts), 'replace')
    expect(s).toEqual(preview.summary)
    expect(listCourses(db).length).toBe(s.addCourses)
    expect(replans()).toBe(1)
    expect(readdirSync(dir)).toEqual([])
  })
})
