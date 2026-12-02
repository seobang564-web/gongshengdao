import { describe, expect, it } from 'vitest'
import { CONTEXT_BUDGET, ELAINA, MESSAGE_MAX, buildContext, buildSnapshot, splitRounds, type Turn } from '@shared/chat'
import { getDay } from '../app/main/db/timetable'
import { THU, todoEnv } from './helpers/todo-env'
import { writeEvidence } from './helpers/evidence'

function turns(rounds: number, len = 20): Turn[] {
  const out: Turn[] = []
  let id = 1
  for (let i = 1; i <= rounds; i++) {
    out.push({ id: id++, role: 'user', content: `问${i}-`.padEnd(len, '问') })
    out.push({ id: id++, role: 'assistant', content: `答${i}-`.padEnd(len, '答') })
  }
  return out
}

describe('上下文拼装', () => {
  it('顺序：人设 → 规则 → 现在 → 记忆 → 摘要，然后是最近的对话', () => {
    const r = buildContext({ persona: ELAINA, snapshot: '【现在】2026-10-22 周四 15:58', memories: ['最近在准备考研'], summary: '用户说过压力大', turns: turns(2) })
    const sys = r.messages[0]
    expect(sys.role).toBe('system')
    const order = ['【人设】', '【规则】', '【现在】', '【相关记忆】', '【更早的对话摘要】'].map((h) => sys.content.indexOf(h))
    expect(order.every((x) => x >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(sys.content).toContain('伊蕾娜')
    expect(sys.content).toContain('从岛上其他居民那里听说过用户的事')
    expect(r.messages.slice(1).map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('没有记忆、没有摘要时这两节不出现（记忆是 11 号的空位）', () => {
    const r = buildContext({ persona: ELAINA, snapshot: '【现在】x', turns: turns(1) })
    expect(r.messages[0].content).not.toContain('【相关记忆】')
    expect(r.messages[0].content).not.toContain('【更早的对话摘要】')
    expect(r.sizes.memory).toBe(0)
  })

  it('最多 20 轮；firstTurnId 指第 20 轮之前的都该进摘要', () => {
    const t = turns(30)
    const r = buildContext({ persona: ELAINA, snapshot: '【现在】x', turns: t })
    expect(r.rounds).toBe(20)
    expect(r.messages).toHaveLength(1 + 40)
    expect(r.firstTurnId).toBe(t[20].id) // 第 11 轮的用户那句
    expect(r.messages[1].content.startsWith('问11-')).toBe(true)
  })

  it('总字数不超过 6000：长对话从最老的一轮往外挤，最新一轮一定在', () => {
    const t = turns(20, 400)
    const r = buildContext({ persona: ELAINA, snapshot: '【现在】'.padEnd(1200, '课'), memories: ['记'.repeat(900)], summary: '摘'.repeat(700), turns: t })
    expect(r.sizes.total).toBeLessThanOrEqual(CONTEXT_BUDGET)
    expect(r.rounds).toBeLessThan(20)
    expect(r.messages.at(-1)!.content.startsWith('答20-')).toBe(true)
    expect(r.sizes.memory).toBeLessThanOrEqual(800)
    expect(r.sizes.summary).toBeLessThanOrEqual(600)
    expect(r.sizes.snapshot).toBeLessThanOrEqual(1200)
  })

  it('一句特别长的话截断到 1500 字，照样放进去', () => {
    const r = buildContext({ persona: ELAINA, snapshot: 'x', turns: [{ id: 1, role: 'user', content: '长'.repeat(5000) }] })
    expect(r.messages[1].content.length).toBe(MESSAGE_MAX)
    expect(r.rounds).toBe(1)
  })

  it('切轮：一句用户的话开一轮；开头没有用户的话的回复自成一轮', () => {
    const r = splitRounds([
      { id: 1, role: 'assistant', content: 'a' },
      { id: 2, role: 'user', content: 'b' },
      { id: 3, role: 'user', content: 'c' },
      { id: 4, role: 'assistant', content: 'd' },
    ])
    expect(r.map((x) => x.map((t) => t.id))).toEqual([[1], [2], [3, 4]])
  })
})

describe('日程快照', () => {
  it('开题 4.3 的周四：第 8 周双周、三门课、上完的标出来、待办和截止', () => {
    const env = todoEnv()
    env.at(THU, '15:58')
    env.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: '2026-10-23', time: '18:00' }, estimateMin: 120, splittable: true, minSeg: 30, maxSeg: 60 })
    const now = { date: THU, minute: 15 * 60 + 58 }
    const text = buildSnapshot({ now, today: getDay(env.db, THU), tomorrow: getDay(env.db, '2026-10-23'), todo: env.todo.today() })
    expect(text).toContain('【现在】2026-10-22 周四 15:58，第8周（双周）')
    expect(text).toMatch(/08:00-09:35 高等数学 A203（已上完）/)
    expect(text).toContain('计算机网络')
    expect(text).toContain('【今日待办】')
    expect(text).toContain('实验报告')
    expect(text).toContain('【截止】实验报告 明天 18:00 截止')
    expect(text).toContain('【明天的课】')
    expect(text.length).toBeLessThanOrEqual(1200)
    writeEvidence('snapshot_sizes.json', { case: '开题 4.3 周四 15:58', chars: text.length, lines: text.split('\n').length })
    env.close()
  })

  it('没设学期：说不知道第几周', () => {
    const env = todoEnv({ timetable: false })
    const text = buildSnapshot({ now: { date: THU, minute: 600 }, today: getDay(env.db, THU), todo: env.todo.today() })
    expect(text).toContain('还没设学期')
    env.close()
  })
})
