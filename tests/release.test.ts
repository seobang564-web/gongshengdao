/**
 * 交付（15 号分支）：首次启动向导的状态、「导出验收记录」（只有计数和状态，不含课程名 / 任务名 / 密钥）、
 * 从 llm 日志里数模型调用（SPEC-AI-5 错误密钥演示的证据）、路径里的主目录打码。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ReleaseService } from '../app/main/release'
import { createLogger } from '../app/main/log/logger'
import { maskHome, normalizeOnboarding, parseLlmLogLine, shouldShowWizard, summarizeLlm } from '@shared/release'
import { todoEnv, type TodoEnv } from './helpers/todo-env'

const dirs: string[] = []
const envs: TodoEnv[] = []
afterEach(() => {
  for (const e of envs.splice(0)) e.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'gsd-release-'))
  dirs.push(d)
  return d
}

const LINE_OK =
  '20:01:02.345 [信息] [llm] 调用完成 {"purpose":"chat","model":"qwen-plus","provider":"qwen","firstTokenMs":900,"totalMs":2100,"toolCalled":false,"tools":[],"toolsOffered":6,"switched":true,"offline":false,"aborted":false,"attempts":[{"provider":"deepseek","model":"deepseek-flash","outcome":"http_401","code":"invalid_api_key","ms":180},{"provider":"qwen","model":"qwen-plus","outcome":"ok","code":null,"ms":900}],"inChars":1200,"outChars":30,"promptTokens":null,"completionTokens":null}'
const LINE_FAIL =
  '20:05:00.001 [警告] [llm] 调用失败 {"purpose":"chat","model":null,"provider":null,"firstTokenMs":null,"totalMs":20,"switched":false,"offline":true,"aborted":false,"attempts":[{"provider":"deepseek","model":"deepseek-flash","outcome":"network","code":null,"ms":10},{"provider":"qwen","model":"qwen-plus","outcome":"network","code":null,"ms":10}]}'

function service(env: TodoEnv, logDir: string, opts: { automated?: boolean } = {}) {
  return new ReleaseService({
    db: env.db,
    log: createLogger({ dir: logDir, name: 'main' }),
    logDir,
    home: '/Users/someone',
    automated: opts.automated ?? false,
    hasKey: () => ({ deepseek: true, qwen: false }),
    media: () => [
      { scene: 'island', dir: '/Users/someone/Desktop/共生岛/视频/island', source: 'default', variants: ['morning', 'noon', 'night'], missing: [], problems: [], ok: true },
      { scene: 'classroom', dir: null, source: null, variants: [], missing: [], problems: ['没有找到目录'], ok: false },
    ],
    env: () => ({ app: '0.1.0', platform: 'win32' }),
    ocr: async () => ({ deps: { ok: true } }),
    runtime: () => ({ desktopMode: 'wallpaper' }),
    now: () => env.clock().getTime(),
  })
}

describe('向导状态', () => {
  it('没走过才弹；自动跑的模式不弹；坏值当没走过', () => {
    expect(normalizeOnboarding(undefined)).toEqual({ doneAt: null, skipped: false })
    expect(normalizeOnboarding({ doneAt: 'x', skipped: 1 })).toEqual({ doneAt: null, skipped: false })
    expect(shouldShowWizard({ doneAt: null, skipped: false }, false)).toBe(true)
    expect(shouldShowWizard({ doneAt: null, skipped: false }, true)).toBe(false)
    expect(shouldShowWizard({ doneAt: 1, skipped: true }, false)).toBe(false)
  })

  it('ReleaseService：每一步的情况；走完以后不再弹', () => {
    const env = todoEnv()
    envs.push(env)
    const r = service(env, tmp())
    const v = r.onboarding()
    expect(v.show).toBe(true)
    expect(v.checks).toEqual({ mediaOk: 1, term: true, periods: 10, routine: false, keys: { deepseek: true, qwen: false }, courses: 3 })
    const done = r.finishOnboarding(false)
    expect(done.show).toBe(false)
    expect(done.state).toEqual({ doneAt: env.clock().getTime(), skipped: false })
    expect(service(env, tmp(), { automated: true }).onboarding().show).toBe(false)
  })
})

describe('llm 日志统计', () => {
  it('只认「调用完成 / 调用失败」那种行，取出切换、离线和每家的结果', () => {
    expect(parseLlmLogLine('20:00:00.000 [信息] [app] 启动 {}', '2026-12-16')).toBeNull()
    expect(parseLlmLogLine('20:00:00.000 [信息] [llm] 调用完成 {坏的', '2026-12-16')).toBeNull()
    const a = parseLlmLogLine(LINE_OK, '2026-12-16')!
    expect(a).toMatchObject({ at: '2026-12-16T20:01:02', purpose: 'chat', provider: 'qwen', ok: true, switched: true, offline: false, firstTokenMs: 900 })
    expect(a.attempts.map((x) => `${x.provider}:${x.outcome}`)).toEqual(['deepseek:http_401', 'qwen:ok'])
    const s = summarizeLlm([a, parseLlmLogLine(LINE_FAIL, '2026-12-16')!])
    expect(s).toMatchObject({ calls: 2, ok: 1, switched: 1, offline: 1, byProvider: { qwen: 1 }, chatFirstTokenMedianMs: 900 })
    expect(s.outcomes.deepseek).toEqual({ 'http_401:invalid_api_key': 1, network: 1 })
    expect(s.recent[0].attempts).toEqual(['deepseek:http_401:invalid_api_key', 'qwen:ok'])
  })

  it('主目录打码：Mac / Windows 两种写法，别的路径不动', () => {
    expect(maskHome('/Users/someone/Desktop/x', '/Users/someone')).toBe('~/Desktop/x')
    expect(maskHome('C:\\Users\\Someone\\Desktop\\v', 'C:\\Users\\someone')).toBe('~\\Desktop\\v')
    expect(maskHome('D:\\gsd_island\\output\\video', 'C:\\Users\\someone')).toBe('D:\\gsd_island\\output\\video')
    expect(maskHome(null, '/Users/someone')).toBeNull()
  })
})

describe('导出验收记录', () => {
  it('只有计数和状态：不含课程名、任务名；路径打码；事件只记种类和次数', async () => {
    const env = todoEnv()
    envs.push(env)
    env.todo.saveTask({ title: '实验报告绝密标题', kind: 'homework', estimateMin: 60, deadline: { date: '2026-12-31', time: '23:59' } })
    const logDir = tmp()
    writeFileSync(join(logDir, 'llm-2026-12-16.log'), [LINE_OK, LINE_FAIL, '20:06:00.000 [信息] [llm] 别的 {}'].join('\n') + '\n')
    const r = service(env, logDir)
    r.noteEvent('task_done')
    r.noteEvent('task_done')
    const out = tmp()
    const file = await r.exportRecord(out, 'win32', 'wrong key!')
    expect(file).toMatch(/acceptance_win32_wrongkey_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/)
    const text = readFileSync(file, 'utf8')
    for (const w of ['高等数学', '计算机网络', '实验报告绝密标题', 'someone']) expect(text).not.toContain(w)
    const rec = JSON.parse(text)
    expect(rec).toMatchObject({ kind: 'gsd-acceptance-record', note: 'wrong key!', keys: { deepseek: true, qwen: false }, ocr: { deps: { ok: true } } })
    expect(rec.db).toMatchObject({ courses: 3, courseSlots: 3, periods: 10, term: true })
    expect(rec.db.tasks.active).toBeGreaterThanOrEqual(0)
    expect(typeof rec.db.sqlite).toBe('string')
    expect(rec.media[0]).toEqual({ scene: 'island', ok: true, source: 'default', dir: '~/Desktop/共生岛/视频/island', variants: ['morning', 'noon', 'night'], missing: 0, problems: 0 })
    expect(rec.events.task_done.count).toBe(2)
    expect(rec.llm).toMatchObject({ calls: 2, switched: 1, offline: 1 })
  })

  it('识别服务出错也照样写', async () => {
    const env = todoEnv()
    envs.push(env)
    const r = new ReleaseService({
      db: env.db,
      log: createLogger({ dir: tmp(), name: 'main' }),
      logDir: tmp(),
      home: '/h',
      automated: false,
      hasKey: () => ({ deepseek: false, qwen: false }),
      media: () => [],
      env: () => ({}),
      ocr: async () => {
        throw new Error('服务没起来')
      },
      runtime: () => ({}),
    })
    const rec = await r.record(null)
    expect(rec.ocr).toEqual({ error: '服务没起来' })
  })
})
