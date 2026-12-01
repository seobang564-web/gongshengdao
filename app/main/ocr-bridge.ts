/**
 * 识别服务的桥：拉起 Python 子进程，在标准输入输出上用 JSON Lines 通信。
 * 协议和错误码见 services/ocr/rpc.py。
 *
 * 行为
 * - start()：拉起子进程，等它发 ready。
 * - request()：发一个请求，等同一个 id 的响应；超时就报错（子进程不杀，下一个请求照常用）。
 * - 子进程意外退出：没回来的请求全部报错，然后按 restartDelaysMs 的间隔重启；
 *   连续失败次数超过这张表的长度就不再重试（状态 stopped，原因在 lastError）。
 *   成功 ready 一次，失败次数清零。
 * - 命令本身起不来（没装 Python、路径不对）：不重试，重试也没用。
 * - stop()：关掉标准输入让服务自己退出，2 秒还没退就强杀。
 *
 * 日志只记方法名、耗时、成败，不记参数和结果（里面以后会有课表内容）。
 * 这个文件不引用 electron，测试里可以直接拉起真的 Python 来测。
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { OcrStatus } from '@shared/ipc'
import type { Logger } from './log/logger'

export const READY_TIMEOUT_MS = 15_000
export const REQUEST_TIMEOUT_MS = 30_000
export const RESTART_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000]
const STOP_GRACE_MS = 2_000

export interface OcrBridgeOptions {
  /** 可执行文件：开发时是 python3 / python，打包后是 PyInstaller 出的 exe */
  command: string
  args: string[]
  cwd?: string
  log?: Logger
  readyTimeoutMs?: number
  requestTimeoutMs?: number
  restartDelaysMs?: number[]
}

/** 服务按协议返回的错误（ok: false） */
export class OcrServiceError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OcrServiceError'
  }
}

interface Pending {
  method: string
  startedAt: number
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
  reject: (e: Error) => void
}

function deferred(): Deferred {
  let resolve!: () => void
  let reject!: (e: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  // 没人等的时候失败了，不要变成「未处理的 Promise 拒绝」
  promise.catch(() => {})
  return { promise, resolve, reject }
}

export class OcrBridge {
  private child: ChildProcessWithoutNullStreams | null = null
  private state: OcrStatus['state'] = 'stopped'
  private version: string | null = null
  private python: string | null = null
  private restarts = 0
  private failures = 0
  private lastError: string | null = null
  private nextId = 1
  private pending = new Map<number, Pending>()
  private ready: Deferred = deferred()
  private readyTimer: NodeJS.Timeout | null = null
  private restartTimer: NodeJS.Timeout | null = null
  private stopping = false

  constructor(private opts: OcrBridgeOptions) {}

  status(): OcrStatus {
    return {
      state: this.state,
      version: this.version,
      python: this.python,
      restarts: this.restarts,
      lastError: this.lastError,
    }
  }

  /** 拉起服务并等它 ready。已经在运行就直接等。 */
  start(): Promise<void> {
    if (this.state === 'ready') return Promise.resolve()
    if (this.state === 'stopped') {
      this.stopping = false
      this.failures = 0
      this.ready = deferred()
      this.spawnChild()
    }
    return this.ready.promise
  }

  async request<T = unknown>(method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    if (this.state === 'stopped') throw new Error(`识别服务没有运行：${this.lastError ?? '还没启动'}`)
    await this.ready.promise
    const child = this.child
    if (!child || this.state !== 'ready') throw new Error('识别服务不可用')

    const id = this.nextId++
    const limit = timeoutMs ?? this.opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.opts.log?.warn('ocr', '请求超时', { method, id, ms: limit })
        reject(new Error(`识别服务 ${limit} 毫秒内没有响应（${method}）`))
      }, limit)
      this.pending.set(id, {
        method,
        startedAt: Date.now(),
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      })
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n', 'utf8')
    })
  }

  /** 停掉服务，不再自动重启。 */
  stop(): Promise<void> {
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    const child = this.child
    if (!child) {
      this.state = 'stopped'
      this.ready.reject(new Error('识别服务已停止'))
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const kill = setTimeout(() => child.kill(), STOP_GRACE_MS)
      child.once('exit', () => {
        clearTimeout(kill)
        resolve()
      })
      child.stdin.end()
    })
  }

  private spawnChild() {
    const { command, args, cwd, log } = this.opts
    this.state = 'starting'
    log?.info('ocr', '启动识别服务', { command, args })

    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(command, args, {
        cwd,
        windowsHide: true,
        // 两头都固定用 UTF-8；Windows 中文系统的 Python 默认是 GBK
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      })
    } catch (e) {
      this.giveUp(`启动失败：${e instanceof Error ? e.message : e}`)
      return
    }
    this.child = child

    let timedOut = false
    this.readyTimer = setTimeout(() => {
      log?.error('ocr', '等 ready 超时，杀掉重来', { ms: this.opts.readyTimeoutMs ?? READY_TIMEOUT_MS })
      timedOut = true
      child.kill()
    }, this.opts.readyTimeoutMs ?? READY_TIMEOUT_MS)

    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line))
    // 服务的日志（标准错误）原样收进 ocr 日志
    createInterface({ input: child.stderr }).on('line', (line) => log?.info('py', line))
    // 子进程先退出时，往它的标准输入写会报 EPIPE；退出事件里已经处理，这里只是不让它变成未捕获异常
    child.stdin.on('error', () => {})

    child.once('error', (e: NodeJS.ErrnoException) => {
      // 命令起不来（ENOENT 等）不会再有 exit 事件
      this.clearReadyTimer()
      this.child = null
      const why =
        e.code === 'ENOENT'
          ? `找不到 ${command}（没装 Python，或者要用环境变量 GSD_PYTHON 指定路径）`
          : e.message
      this.giveUp(`启动失败：${why}`)
    })

    child.once('exit', (code, signal) => {
      if (this.child !== child) return // 已经在 error 事件里处理过
      this.clearReadyTimer()
      this.child = null
      this.failPending(new Error('识别服务退出了，请求没有完成'))
      if (this.stopping) {
        this.state = 'stopped'
        this.ready.reject(new Error('识别服务已停止'))
        log?.info('ocr', '识别服务已停止')
        return
      }
      this.lastError = timedOut ? '启动超时（一直没等到 ready）' : `意外退出（code=${code}, signal=${signal}）`
      log?.error('ocr', '识别服务意外退出', { code, signal })
      this.scheduleRestart()
    })
  }

  private onLine(line: string) {
    const { log } = this.opts
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(line)
    } catch {
      log?.warn('ocr', '标准输出上收到一行不是 JSON 的内容，已忽略', { length: line.length })
      return
    }
    if (msg.event === 'ready') {
      this.clearReadyTimer()
      this.state = 'ready'
      this.failures = 0
      this.version = typeof msg.version === 'string' ? msg.version : null
      this.python = typeof msg.python === 'string' ? msg.python : null
      log?.info('ocr', '识别服务 ready', { version: this.version, python: this.python })
      this.ready.resolve()
      return
    }
    const id = msg.id
    const p = typeof id === 'number' ? this.pending.get(id) : undefined
    if (typeof id !== 'number' || !p) {
      // 超时以后才回来的响应，或者服务对一行坏请求的回复（id 是 null）
      log?.warn('ocr', '收到一条对不上请求的响应，已忽略', { id })
      return
    }
    this.pending.delete(id)
    clearTimeout(p.timer)
    const ms = Date.now() - p.startedAt
    if (msg.ok === true) {
      log?.info('ocr', '请求完成', { method: p.method, id, ms })
      p.resolve(msg.result)
    } else {
      const err = (msg.error ?? {}) as { code?: string; message?: string }
      log?.warn('ocr', '请求失败', { method: p.method, id, ms, code: err.code })
      p.reject(new OcrServiceError(err.code ?? 'unknown', err.message ?? '识别服务报错'))
    }
  }

  private scheduleRestart() {
    const delays = this.opts.restartDelaysMs ?? RESTART_DELAYS_MS
    if (this.failures >= delays.length) {
      this.giveUp(`连续 ${this.failures + 1} 次启动失败，不再重试（最后一次：${this.lastError}）`)
      return
    }
    const delay = delays[this.failures]
    this.failures++
    this.restarts++
    // ready 过的服务崩了：换一个新的 ready，让之后的请求等重启完
    if (this.state === 'ready') this.ready = deferred()
    this.state = 'restarting'
    this.opts.log?.info('ocr', '稍后重启识别服务', { delayMs: delay, attempt: this.failures })
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      this.spawnChild()
    }, delay)
  }

  private giveUp(reason: string) {
    this.state = 'stopped'
    this.lastError = reason
    this.opts.log?.error('ocr', reason)
    this.failPending(new Error(reason))
    this.ready.reject(new Error(reason))
  }

  private failPending(err: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }

  private clearReadyTimer() {
    if (this.readyTimer) clearTimeout(this.readyTimer)
    this.readyTimer = null
  }
}
