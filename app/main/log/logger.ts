/**
 * 日志：每个模块一个文件，按天滚动，保留 7 天（docs/04_Harness/日志规范.md 第 4 节）。
 *
 * 文件名  <name>-YYYY-MM-DD.log，例如 main-2026-11-30.log
 * 一行    12:04:05.123 [信息] [db] 迁移完成 {"version":1}
 *
 * 不能进日志的东西在这里统一挡住，不靠调用的人自觉：
 * - 密钥、令牌、密码：字段名像 key / token / secret / password 的，值打码（数字、布尔除外）；
 *   字符串里出现 sk-xxxx、Bearer xxxx 的，也打码。
 * - 聊天内容、课表图片内容：字段名是 content / messages / prompt / text / reply / image 的，只记长度。
 *
 * 这个文件不引用 electron，测试里可以直接用。
 */
import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

export const KEEP_DAYS = 7

/** 字段名匹配就整个打码 */
const SECRET_KEY = /key|token|secret|passw(or)?d|authorization|cookie|credential/i
/** 字段名匹配就只记长度 */
const CONTENT_KEY = /^(content|contents|messages?|prompt|text|reply|image|images)$/i
/** 字符串里长得像密钥的片段 */
const SECRET_IN_TEXT = /\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,})/g
const MASK = '***'
const MAX_DEPTH = 6

export type LogLevel = 'info' | 'warn' | 'error'
const LEVEL_TEXT: Record<LogLevel, string> = { info: '信息', warn: '警告', error: '错误' }

export interface Logger {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
  warn(tag: string, msg: string, fields?: Record<string, unknown>): void
  error(tag: string, msg: string, fields?: Record<string, unknown>): void
  /** 现在写的是哪个文件 */
  currentFile(): string
}

export interface LoggerOptions {
  dir: string
  /** 文件名前缀：main / ocr / llm */
  name: string
  keepDays?: number
  /** 取当前时间；测试里换成假的，用来验证跨天滚动 */
  now?: () => Date
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeOf = (d: Date) =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`

function sizeOf(v: unknown): string {
  if (typeof v === 'string') return `<${v.length} 字>`
  if (Array.isArray(v)) return `<${v.length} 项>`
  if (v instanceof Uint8Array) return `<${v.byteLength} 字节>`
  return '<略>'
}

export function redactText(s: string): string {
  return s.replace(SECRET_IN_TEXT, MASK)
}

/** 把要写进日志的值过一遍：密钥打码，内容类字段只留长度 */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Error) {
    // 错误要完整的 traceback（日志规范第 1 节），但里面也可能带着密钥
    return redactText(value.stack ?? `${value.name}: ${value.message}`)
  }
  if (depth >= MAX_DEPTH) return '<嵌套太深，略>'
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    // 数字、布尔、null 不可能是密钥，照常记——否则 firstTokenMs（首字耗时，没出字时是 null）、tokens（用量）也会被打码
    if (SECRET_KEY.test(k) && typeof v !== 'number' && typeof v !== 'boolean' && v !== null && v !== undefined) out[k] = MASK
    else if (CONTENT_KEY.test(k)) out[k] = sizeOf(v)
    else out[k] = redact(v, depth + 1)
  }
  return out
}

export function createLogger(opts: LoggerOptions): Logger {
  const { dir, name } = opts
  const keepDays = opts.keepDays ?? KEEP_DAYS
  const now = opts.now ?? (() => new Date())
  const filePattern = new RegExp(`^${name}-(\\d{4}-\\d{2}-\\d{2})\\.log$`)
  let day = ''
  let file = ''

  /** 删掉 keepDays 天以前的文件；今天算第 1 天 */
  function cleanup(today: Date) {
    const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (keepDays - 1))
    const cutoffDay = dayOf(cutoff)
    for (const f of readdirSync(dir)) {
      const m = filePattern.exec(f)
      // 日期是 YYYY-MM-DD，按字符串比就是按时间比
      if (m && m[1] < cutoffDay) {
        try {
          unlinkSync(join(dir, f))
        } catch {
          // 删不掉（比如被别的程序占着）不影响写日志，下次再删
        }
      }
    }
  }

  function roll(d: Date) {
    const today = dayOf(d)
    if (today === day) return
    day = today
    file = join(dir, `${name}-${today}.log`)
    mkdirSync(dir, { recursive: true })
    cleanup(d)
  }

  function write(level: LogLevel, tag: string, msg: string, fields?: Record<string, unknown>) {
    const d = now()
    roll(d)
    let line = `${timeOf(d)} [${LEVEL_TEXT[level]}] [${tag}] ${redactText(msg)}`
    if (fields && Object.keys(fields).length > 0) {
      const safe = redact(fields) as Record<string, unknown>
      // 错误的 traceback 有很多行，单独放在后面，别挤在 JSON 里变成一长串 \n
      const traces: string[] = []
      for (const [k, v] of Object.entries(fields)) {
        if (v instanceof Error) {
          traces.push(String(safe[k]))
          delete safe[k]
        }
      }
      if (Object.keys(safe).length > 0) line += ` ${JSON.stringify(safe)}`
      for (const t of traces) line += `\n${t}`
    }
    // 同步追加：日志量很小，换来的是崩溃前最后一行也落盘
    appendFileSync(file, line + '\n', 'utf8')
  }

  roll(now())
  return {
    info: (tag, msg, fields) => write('info', tag, msg, fields),
    warn: (tag, msg, fields) => write('warn', tag, msg, fields),
    error: (tag, msg, fields) => write('error', tag, msg, fields),
    currentFile: () => file,
  }
}
