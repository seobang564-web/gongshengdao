/**
 * 本机的假模型接口（OpenAI 兼容）：测试、启动验证（smoke）、SPEC-0-3 抓包证据用，不连外网、不要真密钥。
 *
 *   http://127.0.0.1:<端口>/deepseek/chat/completions
 *   http://127.0.0.1:<端口>/qwen/chat/completions
 *
 * 每一家可以设成：正常流式回复、HTTP 出错、一直不响应、答到一半停住、答到一半断开。
 * 收到的每个请求（头 + 体）都记在 requests 里，给抓包检查用——只在内存里，证据文件只写计数。
 * 10 号：respond(provider, fn) 按请求体决定这一次怎么回（脚本模式），用来驱动「模型 → 工具 → 模型」的多步对话。
 * 这个文件不引用 electron。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeBehavior {
  /** ok：正常；error：HTTP 出错；hang：一直不回；stall：吐几段后停住不动；drop：吐几段后断开连接 */
  mode: 'ok' | 'error' | 'hang' | 'stall' | 'drop'
  /** error 时的状态码和错误码 */
  status?: number
  code?: string
  /** 第一段之前等多久（毫秒） */
  delayMs?: number
  /** 两段之间等多久 */
  chunkDelayMs?: number
  /** 回复的话；不给时按请求自动编：有图片 → 一份课表 JSON，否则「好的，我听到了。」 */
  reply?: string
  /** 回一个工具调用（10 号用） */
  toolCall?: { name: string; arguments: string }
  /** 一次回几个工具调用（toolCall 的多个版本） */
  toolCalls?: { name: string; arguments: string }[]
  /** stall / drop 时吐几段后出事 */
  after?: number
  /** 流开头先发几条 keep-alive 注释（DeepSeek 排队时会发） */
  keepAlive?: number
}

export interface FakeRequest {
  provider: string
  headers: Record<string, string | string[] | undefined>
  body: Record<string, unknown>
  at: number
}

/** 假课表：VL 请求的默认回复（课程名都是编的） */
export const FAKE_VLM_REPLY = JSON.stringify({
  courses: [
    { name: '高等数学', teacher: '张老师', weekday: 1, startPeriod: 1, endPeriod: 2, weeks: '1-16周', room: 'A101' },
    { name: '大学英语', teacher: '李老师', weekday: 2, startPeriod: 3, endPeriod: 4, weeks: '1-16周', room: 'B203' },
  ],
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class FakeOpenAi {
  private server: Server | null = null
  private open = new Set<ServerResponse>()
  private behavior = new Map<string, FakeBehavior>()
  private responders = new Map<string, (body: Record<string, unknown>) => FakeBehavior>()
  requests: FakeRequest[] = []
  origin = ''

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve))
    const { port } = this.server.address() as AddressInfo
    this.origin = `http://127.0.0.1:${port}`
    return this.origin
  }

  baseUrl(provider: string): string {
    return `${this.origin}/${provider}`
  }

  set(provider: string, b: FakeBehavior): void {
    this.behavior.set(provider, b)
  }

  /** 脚本模式：每个请求按请求体现算这次怎么回（比 set 优先） */
  respond(provider: string, fn: ((body: Record<string, unknown>) => FakeBehavior) | null): void {
    if (fn) this.responders.set(provider, fn)
    else this.responders.delete(provider)
  }

  reset(): void {
    this.behavior.clear()
    this.responders.clear()
    this.requests = []
  }

  async close(): Promise<void> {
    for (const r of this.open) r.destroy()
    this.open.clear()
    if (this.server) {
      this.server.closeAllConnections?.()
      await new Promise<void>((resolve) => this.server!.close(() => resolve()))
    }
    this.server = null
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.open.add(res)
    res.on('close', () => this.open.delete(res))
    const m = /^\/([a-z]+)\/(?:v1\/)?chat\/completions$/.exec(req.url ?? '')
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    if (!m || req.method !== 'POST') {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":{"code":"not_found"}}')
      return
    }
    const provider = m[1]
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
    this.requests.push({ provider, headers: { ...req.headers }, body, at: Date.now() })
    const r = this.responders.get(provider)
    const b0 = r ? r(body) : (this.behavior.get(provider) ?? { mode: 'ok' })
    const calls = b0.toolCalls ?? (b0.toolCall ? [b0.toolCall] : [])
    const b = { ...b0, toolCall: calls[0] }

    if (b.delayMs) await sleep(b.delayMs)
    if (b.mode === 'hang') return // 不回，等客户端自己超时断开
    if (b.mode === 'error') {
      res
        .writeHead(b.status ?? 500, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ error: { code: b.code ?? 'internal_error', message: 'fake error' } }))
      return
    }

    const reply = b.reply ?? (hasImage(body) ? FAKE_VLM_REPLY : '好的，我听到了。')
    if (body.stream !== true) {
      const message: Record<string, unknown> = { role: 'assistant', content: b.toolCall ? null : reply }
      if (b.toolCall) message.tool_calls = calls.map((c, i) => ({ id: `call_${i}`, type: 'function', function: c }))
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          choices: [{ index: 0, message, finish_reason: b.toolCall ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: reply.length },
        }),
      )
      return
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    for (let i = 0; i < (b.keepAlive ?? 0); i++) {
      res.write(': keep-alive\n\n')
      await sleep(b.chunkDelayMs ?? 5)
    }
    const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`)
    send({ choices: [{ index: 0, delta: { role: 'assistant' } }] })
    const pieces: Record<string, unknown>[] = b.toolCall
      ? calls.flatMap((c, i) => [
          { tool_calls: [{ index: i, id: `call_${i}`, type: 'function', function: { name: c.name, arguments: '' } }] },
          { tool_calls: [{ index: i, function: { arguments: c.arguments.slice(0, 5) } }] },
          { tool_calls: [{ index: i, function: { arguments: c.arguments.slice(5) } }] },
        ])
      : [...splitText(reply)].map((t) => ({ content: t }))
    for (let i = 0; i < pieces.length; i++) {
      if ((b.mode === 'stall' || b.mode === 'drop') && i === (b.after ?? 1)) {
        if (b.mode === 'drop') {
          // 先让已经写出去的几段到达对方，再断开
          await sleep(30)
          res.destroy()
        }
        return // stall：不再写，也不结束
      }
      send({ choices: [{ index: 0, delta: pieces[i] }] })
      if (b.chunkDelayMs) await sleep(b.chunkDelayMs)
    }
    send({ choices: [{ index: 0, delta: {}, finish_reason: b.toolCall ? 'tool_calls' : 'stop' }] })
    send({ choices: [], usage: { prompt_tokens: 10, completion_tokens: reply.length } })
    res.write('data: [DONE]\n\n')
    res.end()
  }
}

function* splitText(s: string): Generator<string> {
  const chars = [...s]
  for (let i = 0; i < chars.length; i += 2) yield chars.slice(i, i + 2).join('')
}

function hasImage(body: Record<string, unknown>): boolean {
  const msgs = Array.isArray(body.messages) ? body.messages : []
  return msgs.some((m: { content?: unknown }) => Array.isArray(m?.content) && m.content.some((p: { type?: string }) => p?.type === 'image_url'))
}
