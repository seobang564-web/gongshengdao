/**
 * 人设卡与切换（11 号，开题 5.6）：两张卡结构完整；切换后上下文用对的卡；聊天记录按人物分、记忆共用；
 * 回复中不能切；页面收到 reset。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ELAINA, PERSONAS, PERSONA_IDS, TEACHER, isChatStreamEvent, personaText } from '@shared/chat'
import { ChatBusyError, ChatService, PERSONA_KEY } from '../app/main/chat'
import { listMessages } from '../app/main/db/chat'
import { getSetting } from '../app/main/db/settings'
import { THU } from './helpers/todo-env'
import { memoryEnv, ok, type MemoryEnv } from './helpers/memory-env'

let env: MemoryEnv
afterEach(() => env?.close())

describe('人设卡', () => {
  it('伊蕾娜、Alice 老师：名字、设定、3–5 句示范、不该说的、离线回复、开场白；都「听说过用户的事」', () => {
    expect(PERSONA_IDS).toEqual(['elaina', 'teacher'])
    for (const p of [ELAINA, TEACHER]) {
      expect(PERSONAS[p.id]).toBe(p)
      expect(p.name && p.intro && p.label && p.offline && p.greeting).toBeTruthy()
      expect(p.examples.length).toBeGreaterThanOrEqual(3)
      expect(p.examples.length).toBeLessThanOrEqual(5)
      expect(p.avoid.some((a) => a.includes('客服腔'))).toBe(true)
      expect(p.card).toContain('你从岛上其他居民那里听说过用户的事')
      // 示范对话不能教模型绕开工具（10 号的规则）
      expect(p.examples.some((e) => /去待办|自己勾/.test(e.reply))).toBe(false)
    }
    expect(TEACHER.name).toBe('Alice')
    expect(personaText(TEACHER)).toContain('Alice：先别慌')
  })

  it('页面收到的 reset 事件格式检查', () => {
    expect(isChatStreamEvent({ kind: 'reset', persona: 'teacher' })).toBe(true)
    expect(isChatStreamEvent({ kind: 'reset', persona: 'nobody' })).toBe(false)
    expect(isChatStreamEvent({ kind: 'changed', scopes: ['reminders'] })).toBe(true)
    expect(isChatStreamEvent({ kind: 'start', turnId: 't', proactive: 'greeting', persona: 'elaina' })).toBe(true)
  })
})

describe('切换对话对象', () => {
  it('切到老师：上下文换成老师的卡，记录记在老师名下；切回来伊蕾娜的记录还在；当前人物存进设置', async () => {
    env = memoryEnv(() => ok('好的。'))
    env.at(THU, '15:00')
    env.chat.send('伊蕾娜在吗')
    await env.chat.idle()
    expect(env.chat.setPersona('teacher')).toBe('teacher')
    expect(env.stream.at(-1)).toEqual({ kind: 'reset', persona: 'teacher' })
    expect(env.chat.history()).toEqual([])
    env.chat.send('老师好')
    await env.chat.idle()
    const sys = String(env.llm.calls.at(-1)!.messages[0].content)
    expect(sys).toContain('你是「Alice」')
    expect(sys).not.toContain('你是「伊蕾娜」')
    expect(listMessages(env.db, 'teacher').map((m) => m.content)).toEqual(['老师好', '好的。'])
    expect(getSetting(env.db, PERSONA_KEY)).toBe('teacher')
    // 重启以后还是老师
    const again = new ChatService({ db: env.db, llm: env.llm, todo: env.todo, push: () => {}, clock: env.clock })
    expect(again.currentPersona()).toBe('teacher')
    env.chat.setPersona('elaina')
    expect(env.chat.history().map((m) => m.content)).toEqual(['伊蕾娜在吗', '好的。'])
    // 伊蕾娜的上下文里没有老师那边的对话
    env.chat.send('刚才说到哪了')
    await env.chat.idle()
    const msgs = env.llm.calls.at(-1)!.messages.map((m) => String(m.content))
    expect(msgs.some((c) => c === '老师好')).toBe(false)
  })

  it('回复中不能切；没有这个人物抛错', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    env = memoryEnv(async () => {
      await gate
      return ok('嗯')
    })
    env.chat.send('在吗')
    expect(() => env.chat.setPersona('teacher')).toThrow(ChatBusyError)
    expect(() => env.chat.setPersona('nobody')).toThrow('没有这个人物')
    release()
    await env.chat.idle()
    expect(env.chat.setPersona('teacher')).toBe('teacher')
  })
})
