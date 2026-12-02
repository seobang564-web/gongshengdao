/**
 * OpenAI 兼容接口的流式返回（Server-Sent Events）解析。
 *
 *   data: {"choices":[{"delta":{"content":"你"}}]}
 *   : keep-alive                     ← 注释行（DeepSeek 排队时会发），忽略
 *   data: [DONE]
 *
 * 网络分片可能把一行切在任何地方（包括一个汉字的 UTF-8 中间），所以先按字节解码、再按行切，剩下半行留到下一片。
 * 这个文件不引用 electron。
 */

/** 一段增量：文字、推理过程（只当「还活着」的信号，不显示）、工具调用的片段、结束原因 */
export interface SseDelta {
  content: string
  reasoning: string
  toolCalls: { index: number; id?: string; name?: string; arguments?: string }[]
  finishReason: string | null
  usage: { prompt: number; completion: number } | null
  /** 这一段是对方报的错（有的服务流到一半在 data 里给 {"error": …}） */
  error: string | null
}

export class SseParser {
  private decoder = new TextDecoder('utf-8')
  private buf = ''
  private dataLines: string[] = []
  done = false

  /** 喂一片字节，返回这片里完整的事件（每个事件一个 data JSON） */
  push(chunk: Uint8Array): SseDelta[] {
    this.buf += this.decoder.decode(chunk, { stream: true })
    return this.drain(false)
  }

  /** 流结束：把剩下的半行也处理掉 */
  end(): SseDelta[] {
    this.buf += this.decoder.decode()
    return this.drain(true)
  }

  private drain(final: boolean): SseDelta[] {
    const out: SseDelta[] = []
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '')
      this.buf = this.buf.slice(i + 1)
      this.line(line, out)
    }
    if (final) {
      if (this.buf) this.line(this.buf.replace(/\r$/, ''), out)
      this.buf = ''
      this.line('', out)
    }
    return out
  }

  private line(line: string, out: SseDelta[]): void {
    if (line === '') {
      // 空行 = 一个事件结束
      if (this.dataLines.length) {
        const data = this.dataLines.join('\n')
        this.dataLines = []
        const d = parseData(data)
        if (d === 'done') this.done = true
        else if (d) out.push(d)
      }
      return
    }
    if (line.startsWith(':')) return
    if (line.startsWith('data:')) {
      const data = line.slice(5).replace(/^ /, '')
      // 有的服务每行 data 后面不空行就接下一行 data；能单独解析成 JSON 的当一个完整事件
      if (data === '[DONE]') {
        this.done = true
        return
      }
      this.dataLines.push(data)
      if (this.dataLines.length === 1 && looksComplete(data)) {
        const d = parseData(data)
        if (d && d !== 'done') {
          this.dataLines = []
          out.push(d)
        }
      }
    }
    // event: / id: / retry: 用不到
  }
}

function looksComplete(s: string): boolean {
  const t = s.trim()
  if (!t.startsWith('{') || !t.endsWith('}')) return false
  try {
    JSON.parse(t)
    return true
  } catch {
    return false
  }
}

function parseData(data: string): SseDelta | 'done' | null {
  if (data.trim() === '[DONE]') return 'done'
  let o: Record<string, unknown>
  try {
    o = JSON.parse(data)
  } catch {
    return null
  }
  return deltaOf(o, true)
}

/** 把一段 JSON（流式的 chunk 或非流式的整个回复）变成 SseDelta */
export function deltaOf(o: Record<string, unknown>, stream: boolean): SseDelta {
  const d: SseDelta = { content: '', reasoning: '', toolCalls: [], finishReason: null, usage: null, error: null }
  const err = o.error as { code?: unknown; type?: unknown; message?: unknown } | undefined
  if (err && typeof err === 'object') d.error = errorCode(err)
  const choice = Array.isArray(o.choices) ? (o.choices[0] as Record<string, unknown> | undefined) : undefined
  if (choice) {
    const m = (stream ? choice.delta : choice.message) as Record<string, unknown> | undefined
    if (m) {
      d.content = textOf(m.content)
      if (typeof m.reasoning_content === 'string') d.reasoning = m.reasoning_content
      if (Array.isArray(m.tool_calls)) {
        m.tool_calls.forEach((tc: Record<string, unknown>, k: number) => {
          const fn = (tc.function ?? {}) as Record<string, unknown>
          d.toolCalls.push({
            index: typeof tc.index === 'number' ? tc.index : k,
            id: typeof tc.id === 'string' ? tc.id : undefined,
            name: typeof fn.name === 'string' ? fn.name : undefined,
            arguments: typeof fn.arguments === 'string' ? fn.arguments : undefined,
          })
        })
      }
    }
    if (typeof choice.finish_reason === 'string') d.finishReason = choice.finish_reason
  }
  const u = o.usage as Record<string, unknown> | undefined
  if (u && typeof u.prompt_tokens === 'number' && typeof u.completion_tokens === 'number') {
    d.usage = { prompt: u.prompt_tokens, completion: u.completion_tokens }
  }
  return d
}

/** content 可能是字符串，也可能是 [{type:'text', text}] */
function textOf(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((p) => (p && typeof p === 'object' && typeof p.text === 'string' ? p.text : '')).join('')
  return ''
}

/**
 * 对方错误里只留错误码（invalid_api_key、Arrearage…），不留 message——有的服务会在 message 里回显半截密钥。
 * 只允许字母数字下划线点横线，最长 40 个字符。
 */
export function errorCode(err: { code?: unknown; type?: unknown }): string {
  const raw = typeof err.code === 'string' && err.code ? err.code : typeof err.type === 'string' ? err.type : ''
  const clean = raw.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40)
  return clean || 'unknown'
}
