/**
 * 识别服务的桥。
 * 前一半拉起真的 Python 服务（services/ocr/main.py）——验收标准「主进程能和 Python 子进程互通」；
 * 后一半用假服务（fixtures/fake-service.mjs）制造崩溃、超时、起不来这些故障。
 * Python 用环境变量 GSD_PYTHON 指定，不设就是 python3（Windows 上是 python）。
 */
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OcrBridge, OcrServiceError, type OcrBridgeOptions } from '../app/main/ocr-bridge'

const ROOT = join(__dirname, '..')
const PYTHON = process.env.GSD_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const SERVICE_DIR = join(ROOT, 'services', 'ocr')
const FAKE = join(__dirname, 'fixtures', 'fake-service.mjs')

const bridges: OcrBridge[] = []
function python(): OcrBridge {
  const b = new OcrBridge({ command: PYTHON, args: [join(SERVICE_DIR, 'main.py')], cwd: SERVICE_DIR })
  bridges.push(b)
  return b
}
function fake(args: string[] = [], opts: Partial<OcrBridgeOptions> = {}): OcrBridge {
  const b = new OcrBridge({ command: process.execPath, args: [FAKE, ...args], restartDelaysMs: [20, 20], ...opts })
  bridges.push(b)
  return b
}
afterEach(async () => {
  await Promise.all(bridges.splice(0).map((b) => b.stop()))
})

describe('真的 Python 服务', () => {
  it('启动、ready、报出版本', async () => {
    const b = python()
    expect(b.status().state).toBe('stopped')
    await b.start()
    expect(b.status()).toMatchObject({ state: 'ready', version: '0.2.0', restarts: 0, lastError: null })
    expect(b.status().python).toMatch(/^3\.\d+\.\d+/)
  })

  it('ping 一个来回，中文和表情没乱码', async () => {
    const b = python()
    await b.start()
    const echo = '你好，伊蕾娜 🧹 第 5 节 A-101'
    expect(await b.request('ping', { echo })).toEqual({ pong: true, echo })
  })

  it('同时发的多个请求各回各的', async () => {
    const b = python()
    await b.start()
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => b.request<{ echo: number }>('ping', { echo: i })),
    )
    expect(results.map((r) => r.echo)).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  it('没有的方法：按协议报错，服务还活着', async () => {
    const b = python()
    await b.start()
    const err = await b.request('nope').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(OcrServiceError)
    expect((err as OcrServiceError).code).toBe('method_not_found')
    expect(await b.request('version')).toMatchObject({ service: 'gsd-ocr', version: '0.2.0' })
  })

  it('不用先等 start：服务还在启动时发的请求会等它 ready', async () => {
    const b = python()
    void b.start()
    expect(await b.request('ping', { echo: 1 })).toEqual({ pong: true, echo: 1 })
  })

  it('stop 以后进程退出，再发请求会报错；可以重新 start', async () => {
    const b = python()
    await b.start()
    await b.stop()
    expect(b.status().state).toBe('stopped')
    await expect(b.request('ping')).rejects.toThrow(/没有运行/)
    await b.start()
    expect(await b.request('ping', { echo: 2 })).toEqual({ pong: true, echo: 2 })
  })
})

describe('故障', () => {
  it('服务崩了：没回来的请求报错，自动重启，之后照常用', async () => {
    const b = fake()
    await b.start()
    const { pid: before } = await b.request<{ pid: number }>('pid')
    await expect(b.request('crash')).rejects.toThrow(/退出了/)
    // 崩溃后马上发的请求会等重启完
    const { pid: after } = await b.request<{ pid: number }>('pid')
    expect(after).not.toBe(before)
    expect(b.status()).toMatchObject({ state: 'ready', restarts: 1 })
    expect(b.status().lastError).toMatch(/意外退出（code=7/)
  })

  it('请求超时：这一个报错，服务不受影响', async () => {
    const b = fake()
    await b.start()
    await expect(b.request('hang', {}, 50)).rejects.toThrow(/50 毫秒内没有响应/)
    expect(await b.request('ping', { echo: 'ok' })).toEqual({ pong: true, echo: 'ok' })
    expect(b.status().restarts).toBe(0)
  })

  it('命令不存在：不重试，原因说清楚', async () => {
    const b = new OcrBridge({ command: 'gsd-no-such-python', args: [] })
    bridges.push(b)
    await expect(b.start()).rejects.toThrow(/找不到 gsd-no-such-python/)
    expect(b.status()).toMatchObject({ state: 'stopped', restarts: 0 })
    await expect(b.request('ping')).rejects.toThrow(/没有运行/)
  })

  it('一启动就崩：按间隔重试，试完就放弃', async () => {
    const b = fake(['--exit-at-start'])
    await expect(b.start()).rejects.toThrow(/连续 3 次启动失败/)
    expect(b.status()).toMatchObject({ state: 'stopped', restarts: 2 })
    expect(b.status().lastError).toMatch(/code=3/)
  })

  it('一直等不到 ready：超时杀掉，算一次失败', async () => {
    const b = fake(['--never-ready'], { readyTimeoutMs: 100, restartDelaysMs: [] })
    await expect(b.start()).rejects.toThrow(/启动超时/)
    expect(b.status().state).toBe('stopped')
  })

  it('等重启的时候 stop：不再重启', async () => {
    const b = fake([], { restartDelaysMs: [60_000] })
    await b.start()
    await expect(b.request('crash')).rejects.toThrow()
    expect(b.status().state).toBe('restarting')
    await b.stop()
    expect(b.status().state).toBe('stopped')
  })
})
