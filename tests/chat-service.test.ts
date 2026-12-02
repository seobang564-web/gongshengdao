import { afterEach, describe, expect, it } from 'vitest'
import type { ChatStreamEvent } from '@shared/chat'
import { ELAINA } from '@shared/chat'
import { ChatBusyError, ChatService } from '../app/main/chat'
import { addMessage, clearChat, countMessages, getSummary, listMessages } from '../app/main/db/chat'
import type { ChatRequest, ChatResult } from '../app/main/llm/client'
import { THU, todoEnv, type TodoEnv } from './helpers/todo-env'

type Script = (req: ChatRequest) => Promise<ChatResult> | ChatResult

const ok = (text: string, extra: Partial<ChatResult> = {}): ChatResult => ({
  ok: true,
  text,
  toolCalls: [],
  provider: 'deepseek',
  model: 'deepseek-flash',
  switched: false,
  offline: null,
  aborted: false,
  firstTokenMs: 5,
  totalMs: 10,
  finishReason: 'stop',
  attempts: [],
  ...extra,
})

/** 假的模型调用层：按 script 回；chat 请求会把回复一段段 onDelta 出去 */
function fakeLlm(script: Script) {
  const calls: ChatRequest[] = []
  return {
    calls,
    async chat(req: ChatRequest): Promise<ChatResult> {
      calls.push(req)
      const r = await script(req)
      if (r.ok && req.onDelta) for (const ch of r.text.match(/.{1,3}/gu) ?? []) req.onDelta(ch)
      return r
    },
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5))

let env: TodoEnv
afterEach(() => env?.close())

function setup(script: Script) {
  env = todoEnv()
  env.at(THU, '15:58')
  const events: ChatStreamEvent[] = []
  const llm = fakeLlm(script)
  const chat = new ChatService({ db: env.db, llm, todo: env.todo, push: (e) => events.push(e), clock: env.clock })
  return { chat, llm, events }
}

describe('聊天服务', () => {
  it('一轮：存用户这句 → start / delta… / done → 存回复；上下文带日程快照', async () => {
    const { chat, llm, events } = setup((req) => (req.purpose === 'chat' ? ok('下午还有一节物理实验哦。') : ok('')))
    const { turnId, message } = chat.send('  今天还有课吗  ')
    expect(message).toMatchObject({ role: 'user', content: '今天还有课吗', status: 'ok' })
    await chat.idle()
    expect(events[0]).toEqual({ kind: 'start', turnId })
    const text = events.filter((e) => e.kind === 'delta').map((e) => (e as { text: string }).text).join('')
    expect(text).toBe('下午还有一节物理实验哦。')
    const done = events.at(-1)!
    expect(done).toMatchObject({ kind: 'done', turnId, switched: false, offline: null, stopped: false })
    expect((done as { message: { content: string; model: string } }).message).toMatchObject({ content: '下午还有一节物理实验哦。', model: 'deepseek-flash' })
    const sys = llm.calls[0].messages[0].content as string
    expect(sys).toContain('【现在】2026-10-22 周四 15:58')
    expect(sys).toContain('大学物理实验')
    expect(llm.calls[0].messages.at(-1)).toEqual({ role: 'user', content: '今天还有课吗' })
    expect(chat.history().map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('正在回的时候再发 → 报错；空话、太长报错', async () => {
    let release!: () => void
    const { chat } = setup(() => new Promise((r) => (release = () => r(ok('好')))))
    chat.send('一')
    expect(() => chat.send('二')).toThrow(ChatBusyError)
    await tick()
    release()
    await chat.idle()
    expect(() => chat.send('   ')).toThrow()
    expect(() => chat.send('字'.repeat(2001))).toThrow(/2000/)
  })

  it('两家都不可用 → 存一句固定的离线回复（status offline），不进以后的上下文', async () => {
    const { chat, llm, events } = setup(() => ok('', { ok: false, offline: 'no_key', provider: null, model: null }))
    chat.send('在吗')
    await chat.idle()
    const done = events.at(-1) as Extract<ChatStreamEvent, { kind: 'done' }>
    expect(done.offline).toBe('no_key')
    expect(done.message).toMatchObject({ content: ELAINA.offline, status: 'offline', model: null })
    // 第二轮：上下文里有两句用户的话，没有离线回复
    chat.send('还在吗')
    await chat.idle()
    const roles = llm.calls[1].messages.slice(1).map((m) => m.content)
    expect(roles).toEqual(['在吗', '还在吗'])
  })

  it('换模型从头答：restart 原样推给页面', async () => {
    const { chat, events } = setup((req) => {
      req.onDelta?.('说到一半')
      req.onRestart?.('qwen')
      return ok('通义千问来答。', { provider: 'qwen', model: 'qwen-plus', switched: true })
    })
    chat.send('你好')
    await chat.idle()
    const kinds = events.map((e) => e.kind)
    expect(kinds.indexOf('restart')).toBeGreaterThan(kinds.indexOf('delta'))
    expect(events.at(-1)).toMatchObject({ switched: true, message: { content: '通义千问来答。', model: 'qwen-plus' } })
  })

  it('停止：说出的半句存成 stopped', async () => {
    const { chat, events } = setup(
      (req) =>
        new Promise((resolve) => {
          req.onDelta?.('我想想')
          req.signal!.addEventListener('abort', () => resolve(ok('', { ok: false, aborted: true, provider: null, model: null })))
        }),
    )
    const { turnId } = chat.send('讲个故事')
    await tick()
    expect(chat.stop('别的')).toBe(false)
    expect(chat.stop(turnId)).toBe(true)
    await chat.idle()
    expect(events.at(-1)).toMatchObject({ kind: 'done', stopped: true, message: { content: '我想想', status: 'stopped' } })
  })

  it('超过 20 轮：攒够 4 轮做一次摘要，只发被挤出去的那几轮；之后上下文带摘要、不带那几轮', async () => {
    const summaries: string[] = []
    const { chat, llm } = setup((req) => {
      if (req.purpose === 'summary') {
        summaries.push(req.messages[1].content as string)
        return ok('用户在准备期中考试。')
      }
      return ok('嗯。')
    })
    for (let i = 1; i <= 24; i++) {
      chat.send(`第${i}句`)
      await chat.idle()
    }
    // 第 24 轮回完时，最近 20 轮以外有 4 轮（第 1–4 句）→ 摘要一次
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('第1句')
    expect(summaries[0]).toContain('第4句')
    expect(summaries[0]).not.toContain('第5句')
    const s = getSummary(env.db, 'elaina')!
    expect(s.content).toBe('用户在准备期中考试。')
    chat.send('第25句')
    await chat.idle()
    const last = llm.calls.filter((c) => c.purpose === 'chat').at(-1)!
    expect(last.messages[0].content).toContain('【更早的对话摘要】\n用户在准备期中考试。')
    const said = last.messages.slice(1).map((m) => m.content)
    expect(said).not.toContain('第1句')
    expect(said.filter((m) => /^第\d+句$/.test(m as string))).toHaveLength(20)
  })

  it('摘要失败不影响聊天，下次再试', async () => {
    let fail = true
    const { chat } = setup((req) => {
      if (req.purpose === 'summary') return fail ? ok('', { ok: false, offline: 'unreachable' }) : ok('摘要')
      return ok('嗯。')
    })
    for (let i = 1; i <= 24; i++) {
      chat.send(`第${i}句`)
      await chat.idle()
    }
    expect(getSummary(env.db, 'elaina')).toBeNull()
    fail = false
    chat.send('第25句')
    await chat.idle()
    expect(getSummary(env.db, 'elaina')?.content).toBe('摘要')
  })

  it('记忆空位：11 号接上以后进【相关记忆】；检索出错当作没有', async () => {
    const { chat, llm } = setup(() => ok('好'))
    chat.setMemoryProvider(async () => ['周五有模拟考'])
    chat.send('明天')
    await chat.idle()
    expect(llm.calls[0].messages[0].content).toContain('【相关记忆】\n- 周五有模拟考')
    chat.setMemoryProvider(async () => {
      throw new Error('坏了')
    })
    chat.send('后天')
    await chat.idle()
    expect(llm.calls[1].messages[0].content).not.toContain('【相关记忆】')
  })
})

describe('聊天记录表', () => {
  it('翻页、清空', () => {
    env = todoEnv({ timetable: false })
    for (let i = 1; i <= 7; i++) addMessage(env.db, { persona: 'elaina', role: i % 2 ? 'user' : 'assistant', content: `m${i}`, at: i })
    const latest = listMessages(env.db, 'elaina', { limit: 3 })
    expect(latest.map((m) => m.content)).toEqual(['m5', 'm6', 'm7'])
    expect(listMessages(env.db, 'elaina', { before: latest[0].id, limit: 3 }).map((m) => m.content)).toEqual(['m2', 'm3', 'm4'])
    expect(clearChat(env.db)).toBe(7)
    expect(countMessages(env.db)).toBe(0)
  })
})
