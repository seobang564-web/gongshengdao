/**
 * 模型调用层（9 号分支，开题 5.1、5.8）：对外只有一个 chat()。
 *
 *   按顺序试 DeepSeek → 通义千问（OpenAI 兼容接口，流式）；没填密钥的那家直接跳过。
 *   一家算「失败」：连不上、HTTP 不是 2xx、10 秒没收到第一个字（或第一段工具调用）、流到一半断了或停了 10 秒以上。
 *   失败就换下一家，从头重新请求同样的 messages；前一家已经吐出了字的，先 onRestart() 让页面清掉。
 *   两家都失败 → offline，给固定的离线回复，由调用的人决定怎么显示（聊天里伊蕾娜说一句，见 @shared/chat/persona）。
 *   调用的人中止（signal）→ 不切换、不算失败，aborted = true。
 *
 * 日志（name = llm）每次调用一行：用途、模型、首字耗时、总耗时、工具名、是否切换、每一家的结果、字数。
 * messages、回复、图片都不传给日志——只传长度。对方的错误只记 HTTP 状态和错误码，不记错误说明（有的会回显半截密钥）。
 *
 * 这个文件不引用 electron：fetch、时钟、密钥、配置都从参数进来，测试里换成假的。
 */
import type { Logger } from '../log/logger'
import type { ModelConfig, OfflineReason, ProviderId } from '@shared/chat'
import { SseParser, deltaOf, errorCode, type SseDelta } from './sse'

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | ContentPart[] | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  /** DeepSeek 思考模式：同一轮工具调用往返时要把上一步的推理原样带回去（10 号） */
  reasoning_content?: string
}

/** 工具定义（OpenAI 的 function calling 格式），10 号分支用 */
export interface ToolDef {
  type: 'function'
  function: { name: string; description?: string; parameters: Record<string, unknown> }
}

/** 调用的用途，只用来记日志和选模型 */
export type LlmPurpose = 'chat' | 'summary' | 'vlm' | 'test' | 'latency' | 'reminder' | 'memory'

export interface ChatRequest {
  messages: LlmMessage[]
  tools?: ToolDef[]
  purpose: LlmPurpose
  /** 默认 true；false 时一次拿到整个回复（课表核验、摘要用） */
  stream?: boolean
  /** chat：对话模型；vl：通义千问的 VL 模型（只有通义千问有） */
  kind?: 'chat' | 'vl'
  /** 只用这几家（按顺序）；默认 [deepseek, qwen]，kind = vl 时只有 qwen */
  providers?: ProviderId[]
  /** 不流式时等多久（毫秒）；流式时按首字 / 卡住的超时 */
  timeoutMs?: number
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  /** 流式：每来一段字调一次 */
  onDelta?: (text: string) => void
  /** 前一家答到一半失败、换下一家从头答：已经给出的字作废 */
  onRestart?: (next: ProviderId) => void
}

export type AttemptOutcome =
  | 'ok'
  | 'no_key'
  | 'timeout'
  | 'stalled'
  | 'network'
  | 'bad_response'
  | 'aborted'
  | `http_${number}`

export interface Attempt {
  provider: ProviderId
  model: string
  outcome: AttemptOutcome
  /** 对方给的错误码（invalid_api_key 之类），没有是 null */
  code: string | null
  ms: number
  firstTokenMs: number | null
}

export interface ChatResult {
  ok: boolean
  text: string
  toolCalls: ToolCall[]
  provider: ProviderId | null
  model: string | null
  /** 第一家没成功、换到了后面的 */
  switched: boolean
  /** 都失败了的原因；成功或中止时是 null */
  offline: OfflineReason | null
  aborted: boolean
  firstTokenMs: number | null
  totalMs: number
  finishReason: string | null
  attempts: Attempt[]
  /** 思考模型的推理过程（不显示、不存库；工具往返时带回给同一家） */
  reasoning?: string
}

export interface LlmClientOptions {
  getConfig: () => ModelConfig
  /** 解密好的、可以发给 baseUrl 这个地址的密钥；没填（或者是给别的服务器填的）是 null。只在发请求时取，用完不留 */
  getKey: (p: ProviderId, baseUrl: string) => string | null
  fetch?: typeof fetch
  now?: () => number
  log?: Logger
  /** 等第一个字最多多久（默认 10 秒，开题 5.8） */
  firstTokenTimeoutMs?: number
  /** 流开始后两段之间最多停多久（默认 10 秒） */
  stallTimeoutMs?: number
  /** 一家最多答多久（默认 90 秒） */
  totalTimeoutMs?: number
}

export const FIRST_TOKEN_TIMEOUT_MS = 10_000
export const STALL_TIMEOUT_MS = 10_000
export const TOTAL_TIMEOUT_MS = 90_000
export const DEFAULT_ORDER: ProviderId[] = ['deepseek', 'qwen']

/** 一家失败的原因，给设置页「测试连接」显示 */
export function attemptText(a: Pick<Attempt, 'outcome' | 'code'>, firstTokenTimeoutMs = FIRST_TOKEN_TIMEOUT_MS): string {
  switch (a.outcome) {
    case 'ok':
      return '正常'
    case 'no_key':
      return '没填密钥'
    case 'timeout':
      return `${Math.round(firstTokenTimeoutMs / 1000)} 秒没有响应`
    case 'stalled':
      return '回复到一半停住了'
    case 'network':
      return '连不上（检查网络或接口地址）'
    case 'bad_response':
      return '对方回的格式不对（检查接口地址和模型名）'
    case 'aborted':
      return '已取消'
    default: {
      const status = Number(a.outcome.slice(5))
      const hint =
        status === 401 || status === 403
          ? '密钥不对或没有权限'
          : status === 402
            ? '账户余额不足'
            : status === 404
              ? '模型名或接口地址不对'
              : status === 429
                ? '请求太频繁或额度用完了'
                : status >= 500
                  ? '对方服务出错'
                  : '请求被拒绝'
      return `${hint}（${status}${a.code && a.code !== 'unknown' ? ` ${a.code}` : ''}）`
    }
  }
}

class AttemptError extends Error {
  constructor(
    public outcome: AttemptOutcome,
    public code: string | null = null,
  ) {
    super(outcome)
  }
}

interface AttemptOk {
  text: string
  reasoning: string
  toolCalls: ToolCall[]
  finishReason: string | null
  firstTokenMs: number | null
  usage: { prompt: number; completion: number } | null
}

export class LlmClient {
  private fetch: typeof fetch
  private now: () => number
  readonly firstTokenTimeoutMs: number
  private stallTimeoutMs: number
  private totalTimeoutMs: number

  constructor(private opts: LlmClientOptions) {
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
    this.now = opts.now ?? Date.now
    this.firstTokenTimeoutMs = opts.firstTokenTimeoutMs ?? FIRST_TOKEN_TIMEOUT_MS
    this.stallTimeoutMs = opts.stallTimeoutMs ?? STALL_TIMEOUT_MS
    this.totalTimeoutMs = opts.totalTimeoutMs ?? TOTAL_TIMEOUT_MS
  }

  /** 哪几家填了密钥（不解密以外不碰密钥） */
  hasKey(p: ProviderId): boolean {
    return this.opts.getKey(p, this.opts.getConfig()[p].baseUrl) !== null
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const t0 = this.now()
    const kind = req.kind ?? 'chat'
    const order = req.providers ?? (kind === 'vl' ? ['qwen' as const] : DEFAULT_ORDER)
    const cfg = this.opts.getConfig()
    const attempts: Attempt[] = []
    let spoke = false
    let result: (AttemptOk & { provider: ProviderId; model: string }) | null = null
    let aborted = false

    for (const provider of order) {
      if (req.signal?.aborted) {
        aborted = true
        break
      }
      const model = kind === 'vl' ? cfg.qwen.vlModel : cfg[provider].model
      const key = this.opts.getKey(provider, cfg[provider].baseUrl)
      if (!key) {
        attempts.push({ provider, model, outcome: 'no_key', code: null, ms: 0, firstTokenMs: null })
        continue
      }
      if (spoke) req.onRestart?.(provider)
      spoke = false
      const ta = this.now()
      try {
        const ok = await this.attempt(cfg[provider].baseUrl, model, key, req, () => {
          spoke = true
        })
        attempts.push({ provider, model, outcome: 'ok', code: null, ms: this.now() - ta, firstTokenMs: ok.firstTokenMs })
        result = { ...ok, provider, model, firstTokenMs: ok.firstTokenMs === null ? null : ok.firstTokenMs + (ta - t0) }
        break
      } catch (e) {
        const err = e instanceof AttemptError ? e : new AttemptError('network')
        attempts.push({ provider, model, outcome: err.outcome, code: err.code, ms: this.now() - ta, firstTokenMs: null })
        if (err.outcome === 'aborted') {
          aborted = true
          break
        }
      }
    }

    const totalMs = this.now() - t0
    const tried = attempts.filter((a) => a.outcome !== 'no_key')
    const offline: OfflineReason | null = result || aborted ? null : tried.length === 0 ? 'no_key' : 'unreachable'
    const out: ChatResult = {
      ok: result !== null,
      text: result?.text ?? '',
      toolCalls: result?.toolCalls ?? [],
      provider: result?.provider ?? null,
      model: result?.model ?? null,
      switched: result !== null && tried.length > 1,
      offline,
      aborted,
      firstTokenMs: result?.firstTokenMs ?? null,
      totalMs,
      finishReason: result?.finishReason ?? null,
      attempts,
      reasoning: result?.reasoning ?? '',
    }
    this.record(req, out, result?.usage ?? null)
    return out
  }

  /** 每次调用一行日志：只有数字、模型名、工具名、结果，不碰内容 */
  private record(req: ChatRequest, r: ChatResult, usage: { prompt: number; completion: number } | null): void {
    const log = this.opts.log
    if (!log) return
    const fields = {
      purpose: req.purpose,
      model: r.model,
      provider: r.provider,
      firstTokenMs: r.firstTokenMs,
      totalMs: r.totalMs,
      toolCalled: r.toolCalls.length > 0,
      tools: r.toolCalls.map((t) => t.function.name),
      toolsOffered: req.tools?.length ?? 0,
      switched: r.switched,
      offline: r.offline,
      aborted: r.aborted,
      attempts: r.attempts.map((a) => ({ provider: a.provider, model: a.model, outcome: a.outcome, code: a.code, ms: a.ms })),
      inChars: req.messages.reduce((n, m) => n + charCount(m.content), 0),
      outChars: r.text.length,
      promptTokens: usage?.prompt ?? null,
      completionTokens: usage?.completion ?? null,
    }
    if (r.ok || r.aborted) log.info('llm', '调用完成', fields)
    else log.warn('llm', '调用失败', fields)
  }

  private async attempt(
    baseUrl: string,
    model: string,
    key: string,
    req: ChatRequest,
    markSpoke: () => void,
  ): Promise<AttemptOk> {
    const stream = req.stream !== false
    const ctrl = new AbortController()
    let reason: AttemptOutcome | null = null
    const abort = (why: AttemptOutcome) => {
      if (reason === null) reason = why
      ctrl.abort()
    }
    const onOuter = () => abort('aborted')
    if (req.signal?.aborted) throw new AttemptError('aborted')
    req.signal?.addEventListener('abort', onOuter)

    // 计时器：流式时先等首字（10 秒），之后每来一段重新计「卡住」（10 秒）；不流式时整个请求一个超时
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const arm = (ms: number, why: AttemptOutcome) => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => abort(why), ms)
    }
    const total = setTimeout(() => abort('timeout'), stream ? this.totalTimeoutMs : (req.timeoutMs ?? this.totalTimeoutMs))
    arm(stream ? this.firstTokenTimeoutMs : (req.timeoutMs ?? this.totalTimeoutMs), 'timeout')

    const body: Record<string, unknown> = { model, messages: req.messages, stream }
    if (stream) body.stream_options = { include_usage: true }
    if (req.tools?.length) body.tools = req.tools
    if (req.temperature !== undefined) body.temperature = req.temperature
    if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens

    const t0 = this.now()
    try {
      let res: Response
      try {
        res = await this.fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: stream ? 'text/event-stream' : 'application/json',
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        })
      } catch {
        throw new AttemptError(reason ?? 'network')
      }
      if (!res.ok) {
        let code: string | null = null
        try {
          const j = (await res.json()) as { error?: { code?: unknown; type?: unknown }; code?: unknown }
          code = j?.error ? errorCode(j.error) : typeof j?.code === 'string' ? errorCode({ code: j.code }) : null
        } catch {
          // 不是 JSON 就不要了
        }
        throw new AttemptError(`http_${res.status}`, code)
      }

      if (!stream) {
        let j: Record<string, unknown>
        try {
          j = (await res.json()) as Record<string, unknown>
        } catch {
          throw new AttemptError(reason ?? 'bad_response')
        }
        const d = deltaOf(j, false)
        if (d.error) throw new AttemptError('bad_response', d.error)
        if (!Array.isArray(j.choices)) throw new AttemptError('bad_response')
        const toolCalls = d.toolCalls.map((t, i) => ({
          id: t.id ?? `call_${i}`,
          type: 'function' as const,
          function: { name: t.name ?? '', arguments: t.arguments ?? '' },
        }))
        return { text: d.content, reasoning: d.reasoning, toolCalls, finishReason: d.finishReason, firstTokenMs: this.now() - t0, usage: d.usage }
      }

      if (!res.body) throw new AttemptError('bad_response')
      const reader = res.body.getReader()
      const parser = new SseParser()
      let text = ''
      let reasoning = ''
      let firstTokenMs: number | null = null
      let alive = false
      let finishReason: string | null = null
      let usage: { prompt: number; completion: number } | null = null
      const calls = new Map<number, { id?: string; name: string; arguments: string }>()

      const apply = (d: SseDelta) => {
        if (d.error) throw new AttemptError('bad_response', d.error)
        if (d.usage) usage = d.usage
        if (d.finishReason) finishReason = d.finishReason
        const visible = d.content.length > 0 || d.toolCalls.length > 0
        if (visible && firstTokenMs === null) firstTokenMs = this.now() - t0
        // 推理过程（思考模型）不显示，但说明对方还活着，不算「10 秒没响应」
        if (d.reasoning) reasoning += d.reasoning
        if (visible || d.reasoning) {
          alive = true
          arm(this.stallTimeoutMs, 'stalled')
        }
        for (const tc of d.toolCalls) {
          const c = calls.get(tc.index) ?? { name: '', arguments: '' }
          if (tc.id) c.id = tc.id
          if (tc.name) c.name += tc.name
          if (tc.arguments) c.arguments += tc.arguments
          calls.set(tc.index, c)
        }
        if (d.content) {
          text += d.content
          markSpoke()
          req.onDelta?.(d.content)
        }
      }

      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (alive) arm(this.stallTimeoutMs, 'stalled')
          for (const d of parser.push(value)) apply(d)
          if (parser.done) break
        }
        for (const d of parser.end()) apply(d)
      } catch (e) {
        if (e instanceof AttemptError) throw e
        throw new AttemptError(reason ?? 'network')
      } finally {
        reader.cancel().catch(() => {})
      }
      if (reason) throw new AttemptError(reason)
      // 没说 [DONE]、也没给结束原因就断了：算断流
      if (!parser.done && finishReason === null) throw new AttemptError(alive ? 'stalled' : 'network')
      if (firstTokenMs === null && finishReason === null) throw new AttemptError('bad_response')
      const toolCalls = [...calls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([i, c]) => ({ id: c.id ?? `call_${i}`, type: 'function' as const, function: { name: c.name, arguments: c.arguments } }))
      return { text, reasoning, toolCalls, finishReason, firstTokenMs, usage }
    } finally {
      clearTimeout(watchdog)
      clearTimeout(total)
      req.signal?.removeEventListener('abort', onOuter)
    }
  }
}

function charCount(c: LlmMessage['content']): number {
  if (typeof c === 'string') return c.length
  if (Array.isArray(c)) return c.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 0), 0)
  return 0
}
