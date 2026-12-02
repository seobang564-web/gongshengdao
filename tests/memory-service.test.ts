/**
 * 记忆服务（11 号）：停 10 分钟整理、cursor、失败重试、向量不可用时的退路和补算、检索进上下文、删除全部记忆。
 * 假模型 + 假向量器 + 假时钟，不连外网、不要 Python。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { addMessage, countMessages } from '../app/main/db/chat'
import { listMemories } from '../app/main/db/memory'
import { getSetting } from '../app/main/db/settings'
import { saveTask } from '../app/main/db/schedule'
import { CURSOR_KEY, RETRY_MS } from '../app/main/memory'
import type { ChatRequest } from '../app/main/llm/client'
import { THU } from './helpers/todo-env'
import { isExtract, memoryEnv, offline, ok, type MemoryEnv } from './helpers/memory-env'

let env: MemoryEnv
afterEach(() => env?.close())

const EXTRACTED = [
  { content: '10 月 28 日（周三）考研模拟考，有点紧张', type: 'plan', importance: 4, follow_at: '2026-10-28 20:00' },
  { content: '不喜欢吃香菜', type: 'preference', importance: 2, follow_at: null },
]

function setup(reply: (req: ChatRequest) => string = () => JSON.stringify(EXTRACTED), opts: { embedder?: boolean } = {}) {
  env = memoryEnv((req) => (isExtract(req) ? ok(reply(req)) : ok('嗯。')), opts)
  env.at(THU, '15:00')
  return env
}

function say(text: string, at = env.clock().getTime()) {
  addMessage(env.db, { persona: 'elaina', role: 'user', content: text, at })
  addMessage(env.db, { persona: 'elaina', role: 'assistant', content: '好。', at: at + 1000 })
}

const extractCalls = () => env.llm.calls.filter(isExtract).length

describe('整理记忆的时机', () => {
  it('最后一条聊天停了不到 10 分钟不整理，满 10 分钟整理一次；没有新的不再整理', async () => {
    setup()
    say('下周三考研模拟考，有点紧张')
    env.setTime(env.clock().getTime() + 9 * 60_000 + 50_000)
    expect(env.memory.tick()).toBe(false)
    env.setTime(env.clock().getTime() + 15_000)
    expect(env.memory.tick()).toBe(true)
    await env.memory.idle()
    expect(extractCalls()).toBe(1)
    const req = env.llm.calls.find(isExtract)!
    expect(req).toMatchObject({ purpose: 'memory', stream: false, temperature: 0 })
    expect(String(req.messages[0].content)).toContain('2026-10-22（星期四）')
    expect(String(req.messages[1].content)).toContain('用户：下周三考研模拟考')
    const mems = listMemories(env.db)
    expect(mems.map((m) => m.content)).toEqual(EXTRACTED.map((e) => e.content))
    expect(mems[0].followAt).toBe(new Date('2026-10-28T20:00:00').getTime())
    expect(mems.every((m) => m.vec?.length === 512)).toBe(true)
    expect(getSetting(env.db, CURSOR_KEY)).toBe(2)
    env.setTime(env.clock().getTime() + 60 * 60_000)
    expect(env.memory.tick()).toBe(false)
  })

  it('只有人物说的话（主动消息、没人接话）不整理，cursor 照样往前走', async () => {
    setup()
    addMessage(env.db, { persona: 'elaina', role: 'assistant', content: '早。', at: env.clock().getTime() })
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    expect(extractCalls()).toBe(0)
    expect(getSetting(env.db, CURSOR_KEY)).toBe(1)
  })

  it('模型不可用 / 回的不是 JSON：cursor 不动，10 分钟后再试', async () => {
    let bad = true
    env = memoryEnv((req) => (isExtract(req) ? (bad ? offline() : ok(JSON.stringify(EXTRACTED))) : ok('')))
    env.at(THU, '15:00')
    say('周三模拟考')
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    expect(env.memory.lastExtract).toMatchObject({ ok: false, reason: 'llm_no_key' })
    expect(getSetting(env.db, CURSOR_KEY)).toBeUndefined()
    env.setTime(env.clock().getTime() + RETRY_MS - 1000)
    expect(env.memory.tick()).toBe(false)
    bad = false
    env.setTime(env.clock().getTime() + 2000)
    expect(env.memory.tick()).toBe(true)
    await env.memory.idle()
    expect(listMemories(env.db)).toHaveLength(2)
  })

  it('同一件事再说一次：合并，不重复新增；工具录进日程的会标出来', async () => {
    let n = 0
    setup(() => (n++ === 0 ? JSON.stringify(EXTRACTED) : JSON.stringify([{ ...EXTRACTED[0], importance: 5 }])))
    say('下周三考研模拟考，有点紧张')
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    addMessage(env.db, { persona: 'teacher', role: 'user', content: '模拟考还是好紧张', at: env.clock().getTime() })
    addMessage(env.db, { persona: 'teacher', role: 'assistant', content: '加了复习任务。', tools: [{ name: 'add_task', outcome: 'ok', message: '加好了' }], at: env.clock().getTime() })
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    expect(String(env.llm.calls.filter(isExtract)[1].messages[1].content)).toContain('Alice：加了复习任务。（这句已经用工具录进日程：add_task）')
    const mems = listMemories(env.db)
    expect(mems).toHaveLength(2)
    expect(mems[0].importance).toBe(5)
    expect(env.memory.lastExtract).toMatchObject({ inserted: 0, merged: 1 })
  })
})

describe('向量模型不可用', () => {
  it('照样整理（向量为空），检索用二元组；模型好了以后补算', async () => {
    setup()
    env.embedder.down = true
    say('下周三考研模拟考')
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    expect(listMemories(env.db).every((m) => m.vec === null)).toBe(true)
    expect(env.memory.status()).toMatchObject({ count: 2, unembedded: 2, embed: 'down' })
    const lines = await env.memory.retrieve('模拟考准备得怎么样')
    expect(lines[0]).toContain('考研模拟考')
    expect(env.memory.lastRetrieve?.by).toBe('bigram')
    env.embedder.down = false
    env.memory.tick()
    await new Promise((r) => setTimeout(r, 10))
    expect(env.memory.status()).toMatchObject({ unembedded: 0, embed: 'ready' })
    await env.memory.retrieve('模拟考')
    expect(env.memory.lastRetrieve?.by).toBe('cosine')
  })
})

describe('检索进上下文', () => {
  it('用户说话时，相关记忆出现在【相关记忆】里（≤ 800 字），两个人物共用', async () => {
    setup()
    say('下周三考研模拟考，有点紧张')
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    env.chat.setPersona('teacher')
    env.chat.send('模拟考我该怎么准备？')
    await env.chat.idle()
    const req = env.llm.calls.filter((c) => c.purpose === 'chat').at(-1)!
    const sys = String(req.messages[0].content)
    expect(sys).toContain('【相关记忆】')
    expect(sys).toContain('10-22 说：10 月 28 日（周三）考研模拟考，有点紧张')
    expect(sys).toContain('你是「Alice」')
  })
})

describe('删除全部记忆', () => {
  it('记忆、两个人物的聊天记录都清空；课表、任务保留；cursor 归零', async () => {
    setup()
    say('下周三考研模拟考')
    addMessage(env.db, { persona: 'teacher', role: 'user', content: '老师好', at: env.clock().getTime() })
    saveTask(env.db, { title: '实验报告', kind: 'homework', estimateMin: 60, deadline: { date: '2026-10-25', time: '23:59' } })
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    await env.memory.idle()
    const r = env.memory.clearAll()
    expect(r).toEqual({ memories: 2, messages: 3 })
    expect(listMemories(env.db)).toHaveLength(0)
    expect(countMessages(env.db)).toBe(0)
    expect(env.todo.tasks().length).toBe(1)
    expect(env.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM course')!.n).toBe(3)
    expect(getSetting(env.db, CURSOR_KEY)).toBe(0)
    expect(env.stream.at(-1)).toEqual({ kind: 'reset', persona: 'elaina' })
    expect(await env.memory.retrieve('模拟考')).toEqual([])
  })

  it('整理到一半删除：回来的结果丢掉，不会把记忆写回去', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    env = memoryEnv(async (req) => {
      if (isExtract(req)) await gate
      return ok(isExtract(req) ? JSON.stringify(EXTRACTED) : '')
    })
    env.at(THU, '15:00')
    say('下周三考研模拟考')
    env.setTime(env.clock().getTime() + 11 * 60_000)
    env.memory.tick()
    env.memory.clearAll()
    release()
    await env.memory.idle()
    expect(listMemories(env.db)).toHaveLength(0)
  })
})
