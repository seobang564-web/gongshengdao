/**
 * 模型调用层：用本机假接口（真的 HTTP + 真的 fetch）测流式、主备切换、超时、离线、中止、工具调用和日志。
 * 超时调短到几百毫秒，不用真等 10 秒；10 秒这个默认值单独断言。
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_CONFIG, type ModelConfig, type ProviderId } from '@shared/chat'
import { FIRST_TOKEN_TIMEOUT_MS, LlmClient, STALL_TIMEOUT_MS, attemptText, type ChatRequest } from '../app/main/llm/client'
import { FakeOpenAi } from '../app/main/llm/fake-server'
import { createLogger } from '../app/main/log/logger'

const SECRET = 'sk-test0123456789abcdefSECRET'
const MARK = '暗号-绝对不能进日志-7731'

let fake: FakeOpenAi
let config: ModelConfig
let logDir: string

beforeAll(async () => {
  fake = new FakeOpenAi()
  await fake.start()
  config = {
    deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') },
    qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') },
  }
  logDir = mkdtempSync(join(tmpdir(), 'gsd-llm-'))
})
afterAll(async () => {
  await fake.close()
  rmSync(logDir, { recursive: true, force: true })
})
afterEach(() => fake.reset())

function client(keys: Partial<Record<ProviderId, string>> = { deepseek: SECRET, qwen: SECRET + 'Q' }, extra = {}) {
  return new LlmClient({
    getConfig: () => config,
    getKey: (p) => keys[p] ?? null,
    log: createLogger({ dir: logDir, name: 'llm' }),
    firstTokenTimeoutMs: 400,
    stallTimeoutMs: 400,
    totalTimeoutMs: 5000,
    ...extra,
  })
}

function req(extra: Partial<ChatRequest> = {}): ChatRequest & { deltas: string[]; restarts: ProviderId[] } {
  const deltas: string[] = []
  const restarts: ProviderId[] = []
  return {
    purpose: 'chat',
    messages: [
      { role: 'system', content: `你是伊蕾娜。${MARK}` },
      { role: 'user', content: `今天有课吗？${MARK}` },
    ],
    onDelta: (t) => deltas.push(t),
    onRestart: (p) => restarts.push(p),
    deltas,
    restarts,
    ...extra,
  }
}

describe('模型调用层', () => {
  it('默认超时是 10 秒（开题 5.8）', () => {
    expect(FIRST_TOKEN_TIMEOUT_MS).toBe(10_000)
    expect(STALL_TIMEOUT_MS).toBe(10_000)
  })

  it('正常：DeepSeek 流式逐段回来，记首字耗时；请求是 OpenAI 格式', async () => {
    fake.set('deepseek', { mode: 'ok', reply: '有的，下午两点物理实验。', delayMs: 80, chunkDelayMs: 10 })
    const r = req()
    const res = await client().chat(r)
    expect(res).toMatchObject({ ok: true, provider: 'deepseek', model: 'deepseek-flash', switched: false, offline: null, text: '有的，下午两点物理实验。' })
    expect(r.deltas.length).toBeGreaterThan(3)
    expect(r.deltas.join('')).toBe(res.text)
    expect(res.firstTokenMs).toBeGreaterThanOrEqual(70)
    expect(res.totalMs).toBeGreaterThanOrEqual(res.firstTokenMs!)
    expect(fake.requests).toHaveLength(1)
    const sent = fake.requests[0]
    expect(sent.provider).toBe('deepseek')
    expect(sent.headers.authorization).toBe(`Bearer ${SECRET}`)
    expect(sent.body).toMatchObject({ model: 'deepseek-flash', stream: true })
    expect(sent.body.tools).toBeUndefined()
  })

  it('keep-alive 注释不算首字', async () => {
    fake.set('deepseek', { mode: 'ok', keepAlive: 3, chunkDelayMs: 60 })
    const res = await client().chat(req())
    expect(res.ok).toBe(true)
    expect(res.firstTokenMs).toBeGreaterThanOrEqual(150)
  })

  it('主模型出错（500）→ 换通义千问', async () => {
    fake.set('deepseek', { mode: 'error', status: 500 })
    fake.set('qwen', { mode: 'ok', reply: '我在。' })
    const r = req()
    const res = await client().chat(r)
    expect(res).toMatchObject({ ok: true, provider: 'qwen', model: 'qwen-plus', switched: true, text: '我在。' })
    expect(res.attempts.map((a) => a.outcome)).toEqual(['http_500', 'ok'])
    expect(r.restarts).toEqual([]) // 主模型没吐字，不用清
    expect(fake.requests.map((q) => q.provider)).toEqual(['deepseek', 'qwen'])
    expect(fake.requests[1].headers.authorization).toBe(`Bearer ${SECRET}Q`)
  })

  it('密钥不对（401 invalid_api_key）→ 换备用，记错误码', async () => {
    fake.set('deepseek', { mode: 'error', status: 401, code: 'invalid_api_key' })
    const res = await client().chat(req())
    expect(res.switched).toBe(true)
    expect(res.attempts[0]).toMatchObject({ outcome: 'http_401', code: 'invalid_api_key' })
    expect(attemptText(res.attempts[0])).toContain('密钥不对')
  })

  it('主模型不响应（超过首字超时）→ 换备用', async () => {
    fake.set('deepseek', { mode: 'hang' })
    const t0 = Date.now()
    const res = await client().chat(req())
    expect(res).toMatchObject({ ok: true, provider: 'qwen', switched: true })
    expect(res.attempts[0].outcome).toBe('timeout')
    expect(Date.now() - t0).toBeLessThan(2000)
    // 首字耗时从这次调用开始算（含等主模型的时间）
    expect(res.firstTokenMs).toBeGreaterThanOrEqual(380)
  })

  it('答到一半断开 → onRestart 后备用从头答', async () => {
    fake.set('deepseek', { mode: 'drop', after: 2, reply: '一二三四五六七八' })
    fake.set('qwen', { mode: 'ok', reply: '重新说一遍。' })
    const r = req()
    const res = await client().chat(r)
    expect(r.restarts).toEqual(['qwen'])
    expect(res).toMatchObject({ ok: true, provider: 'qwen', switched: true, text: '重新说一遍。' })
    expect(res.attempts[0].outcome).toMatch(/network|stalled/)
  })

  it('答到一半停住超过卡住超时 → 换备用', async () => {
    fake.set('deepseek', { mode: 'stall', after: 1 })
    const r = req()
    const res = await client().chat(r)
    expect(res.attempts[0].outcome).toBe('stalled')
    expect(r.restarts).toEqual(['qwen'])
    expect(res.provider).toBe('qwen')
  })

  it('两家都失败 → offline: unreachable', async () => {
    fake.set('deepseek', { mode: 'error', status: 503 })
    fake.set('qwen', { mode: 'hang' })
    const res = await client().chat(req())
    expect(res).toMatchObject({ ok: false, offline: 'unreachable', switched: false, text: '', provider: null })
    expect(res.attempts.map((a) => a.outcome)).toEqual(['http_503', 'timeout'])
  })

  it('没填 DeepSeek 密钥 → 直接用通义千问，不算切换、不等', async () => {
    const res = await client({ qwen: SECRET }).chat(req())
    expect(res).toMatchObject({ ok: true, provider: 'qwen', switched: false })
    expect(res.attempts.map((a) => a.outcome)).toEqual(['no_key', 'ok'])
    expect(fake.requests.map((q) => q.provider)).toEqual(['qwen'])
  })

  it('两家都没填密钥 → offline: no_key，一个请求都不发', async () => {
    const res = await client({}).chat(req())
    expect(res).toMatchObject({ ok: false, offline: 'no_key' })
    expect(fake.requests).toHaveLength(0)
  })

  it('用户中止 → 不切换、不算离线', async () => {
    fake.set('deepseek', { mode: 'ok', reply: '一二三四五六七八九十', chunkDelayMs: 50 })
    const ctrl = new AbortController()
    const r = req({ signal: ctrl.signal, onDelta: () => ctrl.abort() })
    const res = await client().chat(r)
    expect(res).toMatchObject({ ok: false, aborted: true, offline: null })
    expect(fake.requests.map((q) => q.provider)).toEqual(['deepseek'])
  })

  it('tools 原样发出去，分段的 tool_calls 拼回来（10 号用）', async () => {
    fake.set('deepseek', { mode: 'ok', toolCall: { name: 'add_task', arguments: '{"title":"实验报告","minutes":90}' } })
    const tools = [{ type: 'function' as const, function: { name: 'add_task', description: '新建任务', parameters: { type: 'object', properties: {} } } }]
    const res = await client().chat(req({ tools }))
    expect(fake.requests[0].body.tools).toEqual(tools)
    expect(res.toolCalls).toEqual([{ id: 'call_0', type: 'function', function: { name: 'add_task', arguments: '{"title":"实验报告","minutes":90}' } }])
    expect(res.finishReason).toBe('tool_calls')
    expect(res.firstTokenMs).not.toBeNull()
  })

  it('不流式（摘要、VL）：一次拿到整段，用请求自己的超时', async () => {
    fake.set('qwen', { mode: 'ok', reply: '{"courses":[]}' })
    const res = await client().chat(req({ stream: false, kind: 'vl', timeoutMs: 2000 }))
    expect(res).toMatchObject({ ok: true, provider: 'qwen', model: 'qwen3-vl-plus', text: '{"courses":[]}' })
    expect(fake.requests[0].body.stream).toBe(false)
  })

  it('日志：每次一行，有模型、首字耗时、是否切换、工具名；没有内容和密钥', async () => {
    fake.set('deepseek', { mode: 'error', status: 401, code: 'invalid_api_key' })
    fake.set('qwen', { mode: 'ok', toolCall: { name: 'query_schedule', arguments: '{}' } })
    await client().chat(req({ tools: [{ type: 'function', function: { name: 'query_schedule', parameters: {} } }] }))
    const files = readdirSync(logDir).filter((f) => f.startsWith('llm-'))
    const text = files.map((f) => readFileSync(join(logDir, f), 'utf8')).join('')
    const last = text.trim().split('\n').at(-1)!
    expect(last).toContain('"firstTokenMs":')
    expect(last).toContain('"switched":true')
    expect(last).toContain('"tools":["query_schedule"]')
    expect(last).toContain('"model":"qwen-plus"')
    expect(last).toContain('invalid_api_key')
    expect(text).not.toContain(MARK)
    expect(text).not.toContain('今天有课吗')
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('sk-test')
  })
})
