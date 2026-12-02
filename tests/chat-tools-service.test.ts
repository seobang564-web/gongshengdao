/**
 * 聊天服务接上工具以后的一轮（10 号分支）：模型 ⇄ 工具往返、卡片存库、「嘴上答应」重新生成、工具后模型掉线、往返次数上限。
 * 用假的模型调用层（按脚本回），真的 ChatTools + 内存库。
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatStreamEvent } from '@shared/chat'
import { PROMISE_FALLBACK } from '@shared/chat'
import { ChatService, MAX_TOOL_ROUNDS, TOOLS_THEN_OFFLINE } from '../app/main/chat'
import { ChatTools } from '../app/main/chat-tools'
import { listEvents, listTasks } from '../app/main/db/schedule'
import type { ChatRequest, ChatResult, ToolCall } from '../app/main/llm/client'
import { FRI, THU, todoEnv, type TodoEnv } from './helpers/todo-env'

const ok = (text: string, toolCalls: ToolCall[] = []): ChatResult => ({
  ok: true,
  text,
  toolCalls,
  provider: 'deepseek',
  model: 'deepseek-flash',
  switched: false,
  offline: null,
  aborted: false,
  firstTokenMs: 5,
  totalMs: 10,
  finishReason: toolCalls.length ? 'tool_calls' : 'stop',
  attempts: [],
})
const offline = (): ChatResult => ({ ...ok(''), ok: false, provider: null, model: null, offline: 'unreachable' })
let n = 0
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ id: `c${++n}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })

type Script = (req: ChatRequest, i: number) => ChatResult

let env: TodoEnv
afterEach(() => env?.close())

function setup(script: Script) {
  env = todoEnv()
  env.at(THU, '15:58')
  const events: ChatStreamEvent[] = []
  const calls: ChatRequest[] = []
  const llm = {
    async chat(req: ChatRequest): Promise<ChatResult> {
      calls.push({ ...req, messages: [...req.messages] })
      const r = script(req, calls.length - 1)
      if (r.ok && req.onDelta && r.text) req.onDelta(r.text)
      return r
    },
  }
  const tools = new ChatTools({ db: env.db, todo: env.todo, reschedule: env.reschedule, clock: env.clock, onChanged: (scopes) => events.push({ kind: 'changed', scopes }) })
  const chat = new ChatService({ db: env.db, llm, todo: env.todo, tools, push: (e) => events.push(e), clock: env.clock })
  return { chat, calls, events }
}

const ADD = { title: '高数作业', kind: 'homework', estimate_min: 120, deadline_date: FRI }

describe('工具往返', () => {
  it('加任务：模型调 add_task → 执行 → 结果交回 → 模型说话；回复带卡片、存库，页面收到 changed', async () => {
    const { chat, calls, events } = setup((_req, i) => (i === 0 ? ok('', [call('add_task', ADD)]) : ok('加上了，今晚就开始写吧。')))
    chat.send('帮我加个高数作业，明天交，大概两个小时')
    await chat.idle()
    expect(calls).toHaveLength(2)
    expect(calls[0].tools?.map((t) => t.function.name)).toContain('add_task')
    const second = calls[1].messages
    expect(second.at(-2)).toMatchObject({ role: 'assistant', tool_calls: [expect.objectContaining({ function: expect.objectContaining({ name: 'add_task' }) })] })
    expect(second.at(-1)).toMatchObject({ role: 'tool', tool_call_id: expect.any(String) })
    expect(JSON.parse(second.at(-1)!.content as string)).toMatchObject({ outcome: 'ok' })
    expect(listTasks(env.db)).toHaveLength(1)
    const done = events.find((e) => e.kind === 'done') as Extract<ChatStreamEvent, { kind: 'done' }>
    expect(done.message).toMatchObject({ content: '加上了，今晚就开始写吧。', cards: [expect.objectContaining({ tool: 'add_task', type: 'result', status: 'done' })] })
    expect(events).toContainEqual({ kind: 'changed', scopes: ['todo'] })
    expect(chat.history().at(-1)!.cards).toHaveLength(1)
    expect(chat.lastTurn).toMatchObject({ rounds: 2, tools: [{ name: 'add_task', outcome: 'ok', code: null }], regenerated: false })
  })

  it('下一轮的上下文里，那句回复后面有一条系统记录（不混进回复本身）', async () => {
    const { chat, calls } = setup((_req, i) => (i === 0 ? ok('', [call('add_task', ADD)]) : ok('好')))
    chat.send('帮我加个高数作业，明天交，两个小时')
    await chat.idle()
    chat.send('谢谢')
    await chat.idle()
    const msgs = calls.at(-1)!.messages
    const idx = msgs.findIndex((m) => m.role === 'assistant' && m.content === '好')
    expect(msgs[idx + 1]).toMatchObject({ role: 'system', content: expect.stringContaining('add_task：已添加「高数作业」') })
  })

  it('闲聊：带着工具问，模型不调 → 没有卡片、只调一次', async () => {
    const { chat, calls, events } = setup(() => ok('累了就歇会儿。'))
    chat.send('今天好累')
    await chat.idle()
    expect(calls).toHaveLength(1)
    expect((events.find((e) => e.kind === 'done') as { message: { cards: unknown[] } }).message.cards).toEqual([])
  })

  it('缺耗时：模型编了 60 分钟 → 工具不执行、回 need_estimate → 模型追问；库里没有任务', async () => {
    const { chat, calls } = setup((_req, i) => (i === 0 ? ok('', [call('add_task', { ...ADD, estimate_min: 60 })]) : ok('大概要写多久呀？')))
    chat.send('帮我加个高数作业，明天交')
    await chat.idle()
    expect(JSON.parse(calls[1].messages.at(-1)!.content as string)).toMatchObject({ outcome: 'ask', code: 'need_estimate' })
    expect(listTasks(env.db)).toHaveLength(0)
    expect(chat.history().at(-1)).toMatchObject({ content: '大概要写多久呀？', cards: [] })
  })

  it('冲突的活动 / 调课：出待确认卡片，聊天里点确认才写', async () => {
    const { chat } = setup((_req, i) => (i === 0 ? ok('', [call('report_course_change', { course: '高数', action: 'cancel', date: '2026-10-29' })]) : ok('我把调课方案放下面了，你确认一下。')))
    chat.send('下周四高数停课')
    await chat.idle()
    const card = chat.history().at(-1)!.cards[0]
    expect(card).toMatchObject({ type: 'proposal', status: 'pending' })
    expect(env.db.all('SELECT * FROM course_override')).toHaveLength(0)
    expect(chat.card(card.id, 'confirm').card.status).toBe('applied')
    expect(env.db.all('SELECT * FROM course_override')).toHaveLength(1)
    expect(chat.history().at(-1)!.cards[0].status).toBe('applied')
  })

  it('往返次数有上限：模型一直调工具，第 5 次不再给工具', async () => {
    const { chat, calls } = setup((req) => (req.tools ? ok('', [call('query_schedule', { date: THU })]) : ok('今天还有一节实验课。')))
    chat.send('今天还有什么')
    await chat.idle()
    expect(calls).toHaveLength(MAX_TOOL_ROUNDS + 1)
    expect(calls.at(-1)!.tools).toBeUndefined()
    expect(chat.history().at(-1)!.content).toBe('今天还有一节实验课。')
  })

  it('一次多个工具：都执行、都回结果', async () => {
    const { chat, calls } = setup((_req, i) =>
      i === 0 ? ok('', [call('add_event', { title: '社团', date: FRI, start: '12:10', end: '12:40' }), call('query_schedule', { date: FRI })]) : ok('好'),
    )
    chat.send('周五中午 12:10 到 12:40 有社团活动')
    await chat.idle()
    expect(calls[1].messages.filter((m) => m.role === 'tool')).toHaveLength(2)
    expect(listEvents(env.db)).toHaveLength(1)
  })

  it('工具执行了、后面模型掉线：照实说，卡片照样留着', async () => {
    const { chat } = setup((_req, i) => (i === 0 ? ok('', [call('add_task', ADD)]) : offline()))
    chat.send('帮我加个高数作业，明天交，两个小时')
    await chat.idle()
    expect(chat.history().at(-1)).toMatchObject({ content: TOOLS_THEN_OFFLINE, status: 'ok', cards: [expect.objectContaining({ tool: 'add_task' })] })
  })

  it('DeepSeek 的推理过程在同一轮的工具往返里带回去', async () => {
    const { chat, calls } = setup((_req, i) => (i === 0 ? { ...ok('', [call('query_schedule', { date: THU })]), reasoning: '想一想' } : ok('好')))
    chat.send('今天有课吗')
    await chat.idle()
    expect(calls[1].messages.find((m) => m.role === 'assistant' && m.tool_calls)).toMatchObject({ reasoning_content: '想一想' })
  })
})

describe('「嘴上答应」重新生成（SPEC-AI-2）', () => {
  it('说加上了却没调工具 → 清掉、加纠正、重新生成 → 这次调了工具', async () => {
    const { chat, calls, events } = setup((_req, i) => {
      if (i === 0) return ok('好的，已经帮你加上了！')
      if (i === 1) return ok('', [call('add_task', ADD)])
      return ok('加好了，排在今晚。')
    })
    chat.send('帮我加个高数作业，明天交，两个小时')
    await chat.idle()
    expect(events).toContainEqual(expect.objectContaining({ kind: 'restart', reason: 'regenerate' }))
    expect(calls[1].messages.at(-1)).toMatchObject({ role: 'system', content: expect.stringContaining('没有调用任何工具') })
    expect(listTasks(env.db)).toHaveLength(1)
    expect(chat.history().at(-1)!.content).toBe('加好了，排在今晚。')
    expect(chat.lastTurn).toMatchObject({ promiseIssue: 'no_tool', regenerated: true, fallback: false })
  })

  it('重新生成还是假答应 → 换成固定的老实话', async () => {
    const { chat } = setup(() => ok('搞定，已经记下了～'))
    chat.send('记一下我背完单词了')
    await chat.idle()
    expect(chat.history().at(-1)!.content).toBe(PROMISE_FALLBACK)
    expect(chat.lastTurn).toMatchObject({ promiseIssue: 'no_tool', regenerated: true, fallback: true })
  })

  it('只出了待确认卡片却说改好了 → not_confirmed，重新说「请确认」', async () => {
    const { chat, calls } = setup((_req, i) => {
      if (i === 0) return ok('', [call('report_course_change', { course: '高数', action: 'cancel', date: '2026-10-29' })])
      if (i === 1) return ok('好的，已经帮你取消了下周四的高数。')
      return ok('调课方案放在下面了，你确认一下。')
    })
    chat.send('下周四高数停课')
    await chat.idle()
    expect(chat.lastTurn!.promiseIssue).toBe('not_confirmed')
    expect(calls[2].messages.at(-1)!.content).toContain('只出了一张待确认的卡片')
    // 重新生成时不会再执行一遍工具：卡片只有一张
    expect(chat.history().at(-1)!.cards).toHaveLength(1)
  })
})
