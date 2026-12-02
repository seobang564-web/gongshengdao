import { describe, expect, it } from 'vitest'
import { SseParser, errorCode } from '../app/main/llm/sse'

const enc = new TextEncoder()

function feed(text: string, cut: number[]): ReturnType<SseParser['push']> {
  const bytes = enc.encode(text)
  const p = new SseParser()
  const out: ReturnType<SseParser['push']> = []
  let last = 0
  for (const c of [...cut, bytes.length]) {
    out.push(...p.push(bytes.slice(last, c)))
    last = c
  }
  out.push(...p.end())
  return out
}

const chunk = (delta: unknown, extra: Record<string, unknown> = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...extra }] })}\n\n`

describe('SSE 解析', () => {
  const stream = [': keep-alive\n\n', chunk({ role: 'assistant' }), chunk({ content: '你好' }), chunk({ content: '，伊蕾娜' }), chunk({}, { finish_reason: 'stop' }), 'data: [DONE]\n\n'].join('')

  it('整段一次喂和按任意字节切开（包括切在汉字中间）结果一样', () => {
    const whole = feed(stream, [])
    const text = whole.map((d) => d.content).join('')
    expect(text).toBe('你好，伊蕾娜')
    expect(whole.at(-1)?.finishReason).toBe('stop')
    const bytes = enc.encode(stream).length
    for (let step = 1; step < 40; step += 3) {
      const cuts: number[] = []
      for (let i = step; i < bytes; i += step) cuts.push(i)
      const r = feed(stream, cuts)
      expect(r.map((d) => d.content).join('')).toBe(text)
    }
  })

  it('[DONE] 记下结束；注释行忽略；坏行跳过', () => {
    const p = new SseParser()
    const out = p.push(enc.encode(': ping\n\ndata: {坏的\n\n' + chunk({ content: 'a' }) + 'data: [DONE]\n\n'))
    expect(out.map((d) => d.content)).toEqual(['a'])
    expect(p.done).toBe(true)
  })

  it('CRLF 换行也行；最后一段没有空行也处理', () => {
    const out = feed(`data: ${JSON.stringify({ choices: [{ delta: { content: 'x' } }] })}\r\n\r\ndata: ${JSON.stringify({ choices: [{ delta: { content: 'y' } }] })}`, [])
    expect(out.map((d) => d.content).join('')).toBe('xy')
  })

  it('工具调用分段：名字、参数分几段来', () => {
    const s =
      chunk({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'add_task', arguments: '' } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"title":' } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"报告"}' } }] })
    const out = feed(s, [17, 60])
    const args = out.flatMap((d) => d.toolCalls).map((t) => t.arguments ?? '').join('')
    expect(args).toBe('{"title":"报告"}')
    expect(out[0].toolCalls[0]).toMatchObject({ index: 0, id: 'c1', name: 'add_task' })
  })

  it('推理过程和用量单独记', () => {
    const s = chunk({ reasoning_content: '想一想' }) + `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } })}\n\n`
    const out = feed(s, [])
    expect(out[0].reasoning).toBe('想一想')
    expect(out[1].usage).toEqual({ prompt: 12, completion: 3 })
  })

  it('错误码只留安全字符，不留说明', () => {
    expect(errorCode({ code: 'invalid_api_key', type: 'x' })).toBe('invalid_api_key')
    expect(errorCode({ type: 'Arrearage' })).toBe('Arrearage')
    expect(errorCode({ code: 'sk-abc 密钥 "x"' })).toBe('sk-abcx')
    expect(errorCode({})).toBe('unknown')
  })
})
