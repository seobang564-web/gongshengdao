import { describe, expect, it } from 'vitest'
import { LATENCY_PROMPTS, LATENCY_RUNS, median, runLatency, summarizeLatency } from '../app/main/llm/latency'
import type { ChatRequest, ChatResult } from '../app/main/llm/client'

const result = (ms: number | null, extra: Partial<ChatResult> = {}): ChatResult => ({
  ok: ms !== null,
  text: 'x',
  toolCalls: [],
  provider: ms === null ? null : 'deepseek',
  model: ms === null ? null : 'deepseek-flash',
  switched: false,
  offline: ms === null ? 'unreachable' : null,
  aborted: false,
  firstTokenMs: ms,
  totalMs: (ms ?? 0) + 300,
  finishReason: 'stop',
  attempts: [],
  ...extra,
})

describe('首字耗时测试（SPEC-AI-4）', () => {
  it('50 句不同的测试话；中位数、P90', () => {
    expect(LATENCY_RUNS).toBe(50)
    expect(new Set(LATENCY_PROMPTS).size).toBe(50)
    expect(median([1, 2, 3])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(3)
  })

  it('依次调 50 次，不带聊天记录；中位数 ≤ 2 秒算通过', async () => {
    const seen: ChatRequest[] = []
    const r = await runLatency(
      {
        chat: async (req) => {
          seen.push(req)
          return result(800 + seen.length * 10)
        },
      },
      {},
    )
    expect(seen).toHaveLength(50)
    expect(seen.every((q) => q.purpose === 'latency' && q.messages.length === 2)).toBe(true)
    expect(r.count).toBe(50)
    expect(r.medianFirstTokenMs).toBe(1055)
    expect(r.pass).toBe(true)
    expect(JSON.stringify(r.samples)).not.toContain('今天')
  })

  it('有离线的（没出字）就不算通过；超过 2 秒不通过', () => {
    const s = (ms: number | null, i: number) => ({ i, model: 'm', provider: 'deepseek' as const, switched: false, offline: ms === null, firstTokenMs: ms, totalMs: 1 })
    expect(summarizeLatency([s(500, 1), s(null, 2), s(600, 3)], 0).pass).toBe(false)
    expect(summarizeLatency([s(2100, 1), s(2500, 2), s(1900, 3)], 0).pass).toBe(false)
    expect(summarizeLatency([s(1500, 1), s(2000, 2), s(2900, 3)], 0)).toMatchObject({ pass: true, medianFirstTokenMs: 2000, maxFirstTokenMs: 2900 })
  })
})
