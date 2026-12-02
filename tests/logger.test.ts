/** 日志：一行的格式、脱敏、按天滚动、只保留 7 天。 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLogger, redact } from '../app/main/log/logger'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsd-log-test-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = (name: string) => readFileSync(join(dir, name), 'utf8')

describe('写日志', () => {
  it('一行：时间 [级别] [模块] 内容 字段', () => {
    const log = createLogger({ dir, name: 'main', now: () => new Date(2026, 10, 30, 9, 5, 7, 42) })
    log.info('db', '迁移完成', { version: 1 })
    log.warn('ocr', '请求超时')
    expect(read('main-2026-11-30.log')).toBe(
      '09:05:07.042 [信息] [db] 迁移完成 {"version":1}\n09:05:07.042 [警告] [ocr] 请求超时\n',
    )
    expect(log.currentFile()).toBe(join(dir, 'main-2026-11-30.log'))
  })

  it('错误带完整 traceback，放在这一行后面', () => {
    const log = createLogger({ dir, name: 'main', now: () => new Date(2026, 10, 30) })
    log.error('app', '启动失败', { step: 'db', err: new Error('打不开') })
    const text = read('main-2026-11-30.log')
    expect(text).toMatch(/\[错误\] \[app\] 启动失败 \{"step":"db"\}\nError: 打不开\n\s+at /)
  })

  it('目录不存在会自己建', () => {
    const nested = join(dir, 'a', 'logs')
    createLogger({ dir: nested, name: 'main', now: () => new Date(2026, 10, 30) }).info('app', '启动')
    expect(readdirSync(nested)).toEqual(['main-2026-11-30.log'])
  })
})

describe('不能进日志的内容', () => {
  it('密钥类字段打码，包括嵌套在里面的', () => {
    expect(
      redact({
        apiKey: 'sk-abcdefgh12345678',
        Authorization: 'Bearer xyz',
        nested: { access_token: 't', password: 'p', model: 'deepseek-chat' },
      }),
    ).toEqual({ apiKey: '***', Authorization: '***', nested: { access_token: '***', password: '***', model: 'deepseek-chat' } })
  })

  it('名字像密钥但值是数字、布尔、null 的照常记（首字耗时、用量要进日志）', () => {
    expect(redact({ firstTokenMs: 420, totalTokens: 1536, hasApiKey: true, token: 'abc', promptTokens: null })).toEqual({
      firstTokenMs: 420,
      totalTokens: 1536,
      hasApiKey: true,
      token: '***',
      promptTokens: null,
    })
  })

  it('聊天内容、图片只记大小', () => {
    expect(
      redact({
        content: '今天的作业写完了',
        messages: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '嗯' }],
        image: new Uint8Array(1024),
        ms: 320,
      }),
    ).toEqual({ content: '<8 字>', messages: '<2 项>', image: '<1024 字节>', ms: 320 })
  })

  it('字符串里夹着的密钥也打码', () => {
    expect(redact('请求失败：sk-abcdefgh12345678 无效')).toBe('请求失败：*** 无效')
    expect(redact({ reason: 'header 是 Bearer abc.def-ghi_123' })).toEqual({ reason: 'header 是 ***' })
  })

  it('写进文件的就是脱敏以后的：文件里找不到密钥和聊天原文', () => {
    const secret = 'sk-live1234567890abcdef'
    const chat = '我明天要交离散数学作业'
    const log = createLogger({ dir, name: 'llm', now: () => new Date(2026, 10, 30) })
    log.info('llm', `调用完成 ${secret}`, { apiKey: secret, content: chat, model: 'deepseek-chat', firstTokenMs: 420 })
    log.error('llm', '调用失败', { err: new Error(`401 密钥 ${secret} 无效`) })
    const text = read('llm-2026-11-30.log')
    expect(text).not.toContain(secret)
    expect(text).not.toContain(chat)
    expect(text).toContain('"model":"deepseek-chat"')
    expect(text).toContain('"firstTokenMs":420')
    expect(text).toContain(`"content":"<${chat.length} 字>"`)
  })
})

describe('按天滚动，保留 7 天', () => {
  it('过了零点写到新文件', () => {
    let now = new Date(2026, 10, 30, 23, 59, 59)
    const log = createLogger({ dir, name: 'main', now: () => now })
    log.info('app', '昨天')
    now = new Date(2026, 11, 1, 0, 0, 1)
    log.info('app', '今天')
    expect(readdirSync(dir).sort()).toEqual(['main-2026-11-30.log', 'main-2026-12-01.log'])
    expect(read('main-2026-11-30.log')).toContain('昨天')
    expect(read('main-2026-12-01.log')).toContain('今天')
  })

  it('只留最近 7 天的，别的模块和无关文件不动', () => {
    const old = ['main-2026-11-20.log', 'main-2026-11-23.log', 'main-2026-11-24.log', 'main-2026-11-29.log']
    const others = ['ocr-2026-11-01.log', 'gongshengdao.db', 'main-notes.txt']
    for (const f of [...old, ...others]) writeFileSync(join(dir, f), 'x')
    // 今天 11-30，保留 11-24 ~ 11-30 这 7 天
    createLogger({ dir, name: 'main', now: () => new Date(2026, 10, 30, 12) }).info('app', '启动')
    expect(readdirSync(dir).sort()).toEqual(
      ['main-2026-11-24.log', 'main-2026-11-29.log', 'main-2026-11-30.log', ...others].sort(),
    )
  })

  it('跨天的时候也清理', () => {
    let now = new Date(2026, 10, 24, 12)
    const log = createLogger({ dir, name: 'main', now: () => now })
    log.info('app', '第一天')
    now = new Date(2026, 11, 1, 12)
    log.info('app', '七天以后')
    expect(readdirSync(dir)).toEqual(['main-2026-12-01.log'])
  })
})
