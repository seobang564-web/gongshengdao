/**
 * 主动消息（11 号，开题 5.7）：问进度 / 截止风险由 7 号的提醒带出来、人物在聊天里说并回写提醒条；上课提醒不进聊天；
 * 记忆跟进只问一次、过 3 天不问；每天一次问候；关心类每小时最多一条；睡觉时段不说；正在聊就排队；断网用模板。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { addMessage, listMessages } from '../app/main/db/chat'
import { insertMemory } from '../app/main/db/memory'
import { setSetting } from '../app/main/db/settings'
import { CARE_STATE_KEY } from '../app/main/proactive'
import { ChatBusyError } from '../app/main/chat'
import { FRI, THU } from './helpers/todo-env'
import { isSpeak, memoryEnv, offline, ok, type MemoryEnv, type Script } from './helpers/memory-env'

let env: MemoryEnv
afterEach(() => env?.close())

const ms = (date: string, clock: string) => new Date(`${date}T${clock}:00`).getTime()

function setup(script: Script = (req) => ok(isSpeak(req) ? '（人物先开口）' : '嗯。')) {
  env = memoryEnv(script)
  env.at(THU, '15:00')
  // 今天已经问候过，免得问候插进来
  setSetting(env.db, CARE_STATE_KEY, { greetedOn: THU, lastCareAt: null })
  return env
}

const proactiveMsgs = () => listMessages(env.db, 'elaina').filter((m) => m.proactive)
async function settle(present = true) {
  env.proactive.tick(present)
  await env.proactive.idle()
  await env.chat.idle()
}
function follow(content: string, at: number) {
  return insertMemory(env.db, { content, type: 'plan', importance: 4, followAt: at }, null, at - 86_400_000)
}

describe('7 号提醒带出来的', () => {
  it('问进度：人物在聊天里先开口，生成好的话回写提醒条；事件照发', async () => {
    setup()
    env.at(THU, '15:58')
    env.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120, splittable: true })
    for (let t = ms(THU, '17:00'); t <= ms(THU, '17:21'); t += 60_000) {
      env.setTime(t)
      env.reminders.tick()
    }
    await env.proactive.idle()
    await env.chat.idle()
    const msgs = proactiveMsgs()
    expect(msgs.map((m) => [m.proactive, m.content])).toEqual([['progress_check', '（人物先开口）']])
    const req = env.llm.calls.find(isSpeak)!
    const last = req.messages.at(-1)!
    expect(last.role).toBe('system')
    expect(String(last.content)).toContain('【现在由你先开口】')
    expect(String(last.content)).toContain('「实验报告」16:10–17:10 这一段结束了')
    expect(req.tools).toBeUndefined()
    const item = env.reminders.list().find((r) => r.kind === 'progress_check')!
    expect(item.body).toBe('（人物先开口）')
    expect(env.stream).toContainEqual({ kind: 'changed', scopes: ['reminders'] })
    expect(env.stream.find((e) => e.kind === 'start' && e.proactive)).toMatchObject({ proactive: 'progress_check', persona: 'elaina' })
  })

  it('上课、阶段开始只是报时：用模板，不进聊天', async () => {
    setup()
    env.at(THU, '07:50')
    const fired = env.reminders.tick()
    expect(fired.map((f) => f.kind)).toEqual(['class_start'])
    await env.proactive.idle()
    expect(proactiveMsgs()).toEqual([])
    expect(env.llm.calls.filter(isSpeak)).toHaveLength(0)
  })

  it('模型不可用：人物说模板，提醒条保持模板', async () => {
    setup((req) => (isSpeak(req) ? offline() : ok('')))
    env.at(THU, '15:58')
    env.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120, splittable: true })
    for (let t = ms(THU, '17:19'); t <= ms(THU, '17:21'); t += 60_000) {
      env.setTime(t)
      env.reminders.tick()
    }
    await env.proactive.idle()
    const msgs = proactiveMsgs()
    expect(msgs.map((m) => m.content)).toEqual(['「实验报告」16:10–17:10 这一段结束了，做得怎么样？做完了就勾掉，没做也告诉我一声。'])
    expect(env.proactive.spoken.at(-1)).toMatchObject({ kind: 'progress_check', templated: true })
  })

  it('用户正在聊：排队，这一轮说完再开口；同一个作业的旧风险被新的顶掉', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    setup(async (req) => {
      if (req.purpose === 'chat') await gate
      return ok(isSpeak(req) ? '（先开口）' : '回答。')
    })
    env.chat.send('在吗')
    const draft = { kind: 'deadline_risk' as const, title: '实验报告', deadline: { date: FRI, time: '18:00' }, shortfall: 30, gap: 30, minutesLeft: 600, level: 2 as const }
    env.proactive.writer.after!({ id: 1, kind: 'deadline_risk', quiet: false, draft, body: '旧的风险' })
    env.proactive.writer.after!({ id: 2, kind: 'deadline_risk', quiet: false, draft, body: '新的风险' })
    env.proactive.writer.after!({ id: 3, kind: 'progress_check', quiet: true, draft: { kind: 'progress_check', title: 'x', start: '10:00', end: '11:00' }, body: '睡觉时段的' })
    expect(env.proactive.queued()).toBe(1)
    expect(() => env.chat.speak({ kind: 'greeting', refId: null, brief: 'b', fallback: 'f' })).toThrow(ChatBusyError)
    release()
    await env.chat.idle()
    await env.proactive.idle()
    await env.chat.idle()
    const msgs = listMessages(env.db, 'elaina')
    expect(msgs.map((m) => m.role + ':' + (m.proactive ?? ''))).toEqual(['user:', 'assistant:', 'assistant:deadline_risk'])
    expect(String(env.llm.calls.find(isSpeak)!.messages.at(-1)!.content)).toContain('新的风险')
  })
})

describe('记忆跟进与每天问候', () => {
  it('到点、用户在才问；只问一次；问的时候带上这件事', async () => {
    setup()
    const id = follow('10 月 22 日 16:00 C 语言上机考试', ms(THU, '18:00'))
    env.at(THU, '17:59')
    await settle()
    expect(proactiveMsgs()).toEqual([])
    env.at(THU, '18:01')
    await settle(false)
    expect(proactiveMsgs()).toEqual([])
    await settle(true)
    const msgs = proactiveMsgs()
    expect(msgs.map((m) => m.proactive)).toEqual(['followup'])
    const req = env.llm.calls.find(isSpeak)!
    expect(String(req.messages.at(-1)!.content)).toContain('「10 月 22 日 16:00 C 语言上机考试」')
    expect(env.db.get<{ followed_at: number; follow_state: string }>('SELECT followed_at, follow_state FROM memory WHERE id = ?', id)).toEqual({ followed_at: ms(THU, '18:01'), follow_state: 'done' })
    for (const t of ['18:30', '20:00', '22:00']) {
      env.at(THU, t)
      await settle()
    }
    expect(proactiveMsgs()).toHaveLength(1)
  })

  it('两件同时到期：关心类每小时最多一条，第二件一小时以后再问', async () => {
    setup()
    follow('甲', ms(THU, '18:00'))
    follow('乙', ms(THU, '18:00'))
    env.at(THU, '18:05')
    await settle()
    env.at(THU, '19:04')
    await settle()
    expect(proactiveMsgs()).toHaveLength(1)
    env.at(THU, '19:05')
    await settle()
    expect(proactiveMsgs()).toHaveLength(2)
  })

  it('过了 3 天才见到用户：不问了（skipped）；睡觉时段不说，起床后用户在再说', async () => {
    setup()
    const old = follow('很久以前的事', ms(THU, '18:00') - 4 * 86_400_000)
    follow('昨晚的事', ms(THU, '23:30'))
    env.at(FRI, '01:00')
    await settle()
    expect(proactiveMsgs()).toEqual([])
    expect(env.db.get<{ follow_state: string }>('SELECT follow_state FROM memory WHERE id = ?', old)?.follow_state).toBe('skipped')
    env.at(FRI, '07:30')
    await settle()
    const msgs = proactiveMsgs()
    expect(msgs.map((m) => m.proactive)).toEqual(['followup'])
    // 今天第一次见面：跟进里顺便打招呼，问候不再单独来一条
    expect(String(env.llm.calls.find(isSpeak)!.messages.at(-1)!.content)).toContain('今天第一次见到用户')
    env.at(FRI, '10:00')
    await settle()
    expect(proactiveMsgs()).toHaveLength(1)
  })

  it('每天第一次回到桌面问候一次；断网用模板（提一句今天的课）', async () => {
    setup((req) => (isSpeak(req) ? offline() : ok('')))
    setSetting(env.db, CARE_STATE_KEY, { greetedOn: null, lastCareAt: null })
    env.at(THU, '07:20')
    env.proactive.arrive()
    await env.proactive.idle()
    env.at(THU, '09:30')
    env.proactive.arrive()
    await env.proactive.idle()
    const msgs = proactiveMsgs()
    expect(msgs.map((m) => [m.proactive, m.content])).toEqual([['greeting', '早。今天有 3 节课，第一节是高等数学，08:00 开始。']])
    env.at(FRI, '08:00')
    env.proactive.arrive()
    await env.proactive.idle()
    expect(proactiveMsgs()).toHaveLength(2)
  })

  it('删除全部记忆：排着的不说了', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    setup(async (req) => {
      if (req.purpose === 'chat') await gate
      return ok('嗯')
    })
    follow('甲', ms(THU, '14:00'))
    addMessage(env.db, { persona: 'elaina', role: 'user', content: '早', at: ms(THU, '14:30') })
    env.chat.send('在吗')
    env.proactive.tick(true)
    expect(env.proactive.queued()).toBe(1)
    env.memory.clearAll()
    release()
    await env.chat.idle()
    await env.proactive.idle()
    expect(env.proactive.queued()).toBe(0)
    expect(listMessages(env.db, 'elaina').filter((m) => m.proactive)).toEqual([])
  })
})
