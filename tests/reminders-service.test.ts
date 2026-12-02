/**
 * 提醒的主进程逻辑（7 号分支，T-P1-08）：内存库 + 可以拨的假时钟，直接调 ReminderService.tick()。
 * 课表是开题 4.3 的第 8 周周四（高等数学 08:00 开始）；实验报告按开题 4.5 在 15:58 录入，排成 16:10–17:10、19:30–20:30。
 *
 *   开始提醒        上课前 10 分钟、阶段开始前 5 分钟各一次，反复 tick 不重发；开课后才打开应用的不补
 *   超时问进度      阶段结束 10 分钟还没勾问一次；勾了的不问；每段只问一次；结束 2 小时后才打开的不补问
 *   截止风险        拨钟走两天半：间隔 3 小时 → 1 小时 → 30 分钟，最短间隔压得住；每次同时发系统通知；过了截止只说一次
 *   知道了          不解除风险，到间隔照样提醒
 *   暂停            到今晚 / 明早，期间 0 条，到点马上一条
 *   睡觉时段        阶段提醒只记 quiet，不发事件不通知；截止风险夜里 0 条，起床只来一条
 *   重启 / 唤醒     同一个库新建服务、或者时钟一下跳过几个小时：发过的不重发、过期的不补、风险只来一条
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { isAppEvent, type DeadlineRiskEvent, type ReminderEvent } from '@shared/events'
import { HOUR, MIN, RISK_LEVEL_INTERVAL, localMs, riskLevel } from '@shared/reminders'
import { ReminderService, type FiredReminder } from '../app/main/reminders'
import { writeEvidence } from './helpers/evidence'
import { FRI, THU, todoEnv, type TodoEnv } from './helpers/todo-env'

const SAT = '2026-10-24'

interface Env extends TodoEnv {
  rs: ReminderService
  notes: { title: string; body: string }[]
  /** 新建一个服务（模拟应用重启），用同一个库和时钟 */
  restart(): ReminderService
}

const envs: Env[] = []
function env(): Env {
  const e = todoEnv() as Env
  e.notes = []
  const make = () =>
    new ReminderService({
      db: e.db,
      todo: e.todo,
      clock: e.clock,
      emit: (ev) => e.events.push(ev),
      notify: (n) => {
        e.notes.push({ title: n.title, body: n.body })
        return true
      },
    })
  e.rs = make()
  e.restart = () => (e.rs = make())
  envs.push(e)
  return e
}
afterEach(() => {
  for (const e of envs.splice(0)) e.close()
})

const evidence: Record<string, unknown> = {}
afterAll(() => {
  writeEvidence('reminders_scenarios.json', evidence)
})

const ms = (date: string, clock: string) => new Date(`${date}T${clock}:00`).getTime()
const hm = (t: number) => {
  const d = new Date(t)
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 从 from 到 to（含）每 step 分钟 tick 一次（先让待办看跨天），收集发出 / 记下的 */
function run(e: Env, from: number, to: number, step = 1): FiredReminder[] {
  const out: FiredReminder[] = []
  for (let t = from; t <= to; t += step * MIN) {
    e.setTime(t)
    e.todo.tick()
    out.push(...e.rs.tick())
  }
  return out
}
const reminderEvents = (e: Env) => e.events.filter((x): x is ReminderEvent => x.type === 'reminder')
const riskEvents = (e: Env) => e.events.filter((x): x is DeadlineRiskEvent => x.type === 'deadline_risk')

/** 开题 4.5：15:58 录入实验报告（明天 18:00 截止，120 分钟）→ 16:10–17:10、19:30–20:30 */
function report(e: Env) {
  e.at(THU, '15:58')
  const t = e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120, splittable: true })
  const blocks = e.todo.today().blocks
  expect(blocks.map((b) => [b.startMin, b.endMin])).toEqual([
    [16 * 60 + 10, 17 * 60 + 10],
    [19 * 60 + 30, 20 * 60 + 30],
  ])
  return { task: t, blocks }
}

describe('开始提醒', () => {
  it('上课前 10 分钟提醒一次（07:50），反复 tick 不重发；只在应用内显示，不发系统通知', () => {
    const e = env()
    const fired = run(e, ms(THU, '07:30'), ms(THU, '08:20'))
    const cls = fired.filter((f) => f.kind === 'class_start')
    expect(cls.map((f) => [hm(f.firedAt), f.title, f.body])).toEqual([[hm(ms(THU, '07:50')), '高等数学', '10 分钟后上高等数学（A203），08:00 开始。']])
    const [ev] = reminderEvents(e)
    expect(isAppEvent(ev)).toBe(true)
    expect(ev).toMatchObject({ kind: 'class_start', ref: { kind: 'course_slot' }, title: '高等数学', at: ms(THU, '08:00'), reminderId: cls[0].id })
    expect(e.notes).toEqual([])
    evidence.class_start = { firedAt: hm(cls[0].firedAt), body: cls[0].body, event: ev }
  })

  it('开课后 3 分钟才打开应用：还提醒（「要开始了」）；开课后 6 分钟才打开：不补', () => {
    const e = env()
    e.at(THU, '08:03')
    expect(e.rs.tick().filter((f) => f.kind === 'class_start').map((f) => f.body)).toEqual(['高等数学（A203）要开始了。'])
    const late = env()
    late.at(THU, '08:06')
    expect(late.rs.tick().filter((f) => f.kind === 'class_start')).toEqual([])
  })

  it('阶段开始前 5 分钟（16:05）提醒一次；提前量改成 15 分钟就是 15:55 以后马上', () => {
    const e = env()
    const { blocks } = report(e)
    const fired = run(e, ms(THU, '15:58'), ms(THU, '16:20')).filter((f) => f.kind === 'block_start')
    expect(fired.map((f) => [hm(f.firedAt), f.body])).toEqual([[hm(ms(THU, '16:05')), '5 分钟后开始「实验报告」（16:10–17:10）。']])
    expect(reminderEvents(e).find((x) => x.kind === 'block_start')?.ref).toEqual({ kind: 'schedule_block', id: blocks[0].id })

    const e2 = env()
    report(e2)
    e2.rs.setConfig({ blockLead: 15 })
    expect(e2.rs.tick().filter((f) => f.kind === 'block_start').map((f) => f.body)).toEqual(['12 分钟后开始「实验报告」（16:10–17:10）。'])
  })

  it('关掉开关不发', () => {
    const e = env()
    e.rs.setConfig({ classOn: false })
    expect(run(e, ms(THU, '07:45'), ms(THU, '08:05')).filter((f) => f.kind === 'class_start')).toEqual([])
    e.rs.setConfig({ classOn: true, enabled: false })
    report(e)
    expect(run(e, ms(THU, '16:00'), ms(THU, '17:30'))).toEqual([])
  })
})

describe('超时问进度（开题 4.7）', () => {
  it('17:10 结束、没勾：17:20 问一次，之后不再问；用户不回答也不改任何东西', () => {
    const e = env()
    const { task, blocks } = report(e)
    const fired = run(e, ms(THU, '16:30'), ms(THU, '19:00')).filter((f) => f.kind === 'progress_check')
    expect(fired.map((f) => hm(f.firedAt))).toEqual([hm(ms(THU, '17:20'))])
    expect(fired[0].body).toBe('「实验报告」16:10–17:10 这一段结束了，做得怎么样？做完了就勾掉，没做也告诉我一声。')
    // 不推断做完、不顺延：块还是 planned、剩余没扣
    const row = e.db.get<{ status: string; start_min: number }>('SELECT status, start_min FROM schedule_block WHERE id = ?', blocks[0].id)
    expect(row).toEqual({ status: 'planned', start_min: 16 * 60 + 10 })
    expect(e.todo.tasks().find((s) => s.task.id === task.id)?.task.remainingMin).toBe(120)
    // 提醒列表里能看到，点「做完了」（勾掉）后自动消失
    expect(e.rs.list().map((r) => r.kind)).toEqual(['progress_check'])
    e.todo.check(blocks[0].id)
    expect(e.rs.list()).toEqual([])
    evidence.progress_check = { firedAt: hm(fired[0].firedAt), body: fired[0].body, blockAfter: row }
  })

  it('17:20 之前就勾掉了：不问', () => {
    const e = env()
    const { blocks } = report(e)
    e.at(THU, '17:12')
    e.todo.check(blocks[0].id)
    expect(run(e, ms(THU, '17:12'), ms(THU, '18:00')).filter((f) => f.kind === 'progress_check')).toEqual([])
  })

  it('结束 2 小时以后才打开应用：不补问', () => {
    const e = env()
    report(e)
    e.at(THU, '19:11')
    expect(e.rs.tick().filter((f) => f.kind === 'progress_check')).toEqual([])
  })
})

describe('截止风险（开题 4.8）', () => {
  /** 周四 08:00 录一个周六 22:00 截止、还要 100 小时的作业（一定排不完）；全天都能排，没有睡觉时段 */
  function bigHomework(e: Env) {
    e.at(THU, '08:00')
    e.todo.setConfig({ dayStart: '00:00', dayEnd: '24:00' })
    return e.todo.saveTask({ title: '课程设计', kind: 'homework', deadline: { date: SAT, time: '22:00' }, estimateMin: 6000 })
  }

  it('拨钟走两天半：> 24 小时每 3 小时、6–24 小时每 1 小时、6 小时以内每 30 分钟；每次同时发系统通知；过了截止只说一次', () => {
    const e = env()
    const t = bigHomework(e)
    const deadline = ms(SAT, '22:00')
    const fired = run(e, ms(THU, '08:00'), ms(SAT, '23:30'), 5).filter((f) => f.kind === 'deadline_risk' || f.kind === 'deadline_overdue')
    const risks = fired.filter((f) => f.kind === 'deadline_risk')
    const timeline = risks.map((f, i) => {
      const left = (deadline - f.firedAt) / MIN
      return { at: hm(f.firedAt), minutesLeft: left, level: riskLevel(left), gap: i === 0 ? null : (f.firedAt - risks[i - 1].firedAt) / MIN }
    })
    // 同一档里间隔正好是这一档的间隔；换档那一次介于新旧两档之间
    for (let i = 1; i < timeline.length; i++) {
      const cur = timeline[i]
      const prev = timeline[i - 1]
      if (cur.level === prev.level) expect(cur.gap, cur.at).toBe(RISK_LEVEL_INTERVAL[cur.level])
      else {
        expect(cur.gap!, cur.at).toBeGreaterThanOrEqual(RISK_LEVEL_INTERVAL[cur.level])
        expect(cur.gap!, cur.at).toBeLessThanOrEqual(RISK_LEVEL_INTERVAL[prev.level])
      }
    }
    const count = (l: number) => timeline.filter((x) => x.level === l).length
    // 62 小时：前 38 小时 13 次（每 3 小时）、中间 18 小时 18 次、最后 6 小时 12 次
    expect([count(1), count(2), count(3)]).toEqual([13, 18, 12])
    expect(timeline[0]).toMatchObject({ at: hm(ms(THU, '08:00')), level: 1 })
    expect(timeline.at(-1)!.minutesLeft).toBe(30)
    // 过了截止：22:00 那一刻说一次，之后不再说
    const overdue = fired.filter((f) => f.kind === 'deadline_overdue')
    expect(overdue.map((f) => hm(f.firedAt))).toEqual([hm(deadline)])
    // 事件：结构对、档位对、带缺口和提醒 id；系统通知和风险提醒一样多
    const events = riskEvents(e)
    expect(events).toHaveLength(fired.length)
    expect(events.every(isAppEvent)).toBe(true)
    expect(events[0]).toMatchObject({ taskId: t.id, title: '课程设计', deadline, level: 1, overdue: false, reminderId: risks[0].id })
    expect(events.at(-1)).toMatchObject({ overdue: true, level: 3 })
    expect(e.notes).toHaveLength(fired.length)
    expect(e.notes[0].title).toBe('截止风险：课程设计')
    expect(e.notes.at(-1)!.title).toBe('已过截止：课程设计')
    evidence.risk_dynamic_interval = { deadline: hm(deadline), count: { level1: count(1), level2: count(2), level3: count(3) }, overdue: overdue.map((f) => hm(f.firedAt)), timeline, firstBody: risks[0].body }
  })

  it('最短间隔设 60 分钟：6 小时以内也是每 1 小时；设 240：每档都是 4 小时', () => {
    const e = env()
    bigHomework(e)
    e.rs.setConfig({ riskMinInterval: 60 })
    const last6h = run(e, ms(SAT, '15:00'), ms(SAT, '21:59'), 5).filter((f) => f.kind === 'deadline_risk')
    const gaps = last6h.slice(1).map((f, i) => (f.firedAt - last6h[i].firedAt) / MIN)
    expect(gaps.length).toBeGreaterThan(4)
    expect(new Set(gaps)).toEqual(new Set([60]))

    const e2 = env()
    bigHomework(e2)
    e2.rs.setConfig({ riskMinInterval: 240 })
    const all = run(e2, ms(THU, '08:00'), ms(SAT, '21:59'), 5).filter((f) => f.kind === 'deadline_risk')
    expect(new Set(all.slice(1).map((f, i) => (f.firedAt - all[i].firedAt) / MIN))).toEqual(new Set([240]))
    evidence.risk_min_interval = { min60_last6h_gaps: gaps, min240_count: all.length }
  })

  it('「知道了」只表示收到：风险还在，到间隔照样再提醒', () => {
    const e = env()
    bigHomework(e)
    const riskList = () => e.rs.list().filter((r) => r.kind === 'deadline_risk')
    const [first] = run(e, ms(THU, '08:00'), ms(THU, '08:00')).filter((f) => f.kind === 'deadline_risk')
    expect(riskList().map((r) => r.id)).toEqual([first.id])
    expect(e.rs.ack(first.id)).toBe(true)
    expect(e.rs.ack(first.id)).toBe(false) // 点两次不出错
    expect(riskList()).toEqual([])
    const next = run(e, ms(THU, '08:05'), ms(THU, '11:30'), 5).filter((f) => f.kind === 'deadline_risk')
    expect(next.map((f) => hm(f.firedAt))).toEqual([hm(ms(THU, '11:00'))])
    expect(riskList().map((r) => r.id)).toEqual([next[0].id]) // 列表里每个作业只留最新一条
    evidence.ack_keeps_risk = { first: hm(first.firedAt), ackedThenNext: hm(next[0].firedAt) }
  })

  it('暂停到今晚（19:00）：期间 0 条，19:00 马上一条；之后照常按间隔', () => {
    const e = env()
    bigHomework(e)
    run(e, ms(THU, '08:00'), ms(THU, '14:00'), 5)
    e.at(THU, '14:00')
    const risk = () => e.rs.list().find((r) => r.kind === 'deadline_risk')
    // 全天都能排：「几点开始安排」是 00:00，明早就是周五 00:00
    expect(risk()?.risk?.snooze).toEqual({ tonight: ms(THU, '19:00'), morning: ms(FRI, '00:00') })
    expect(e.rs.snooze(risk()!.risk!.taskId, 'tonight')).toBe(ms(THU, '19:00'))
    expect(risk()).toBeUndefined() // 暂停顺带把这条标成知道了
    const during = run(e, ms(THU, '14:05'), ms(THU, '18:55'), 5).filter((f) => f.kind === 'deadline_risk')
    expect(during).toEqual([])
    const after = run(e, ms(THU, '19:00'), ms(THU, '23:00'), 5).filter((f) => f.kind === 'deadline_risk')
    expect(after.map((f) => hm(f.firedAt))).toEqual([hm(ms(THU, '19:00')), hm(ms(THU, '22:00'))])
    evidence.snooze_tonight = { snoozedAt: '14:00', during: during.length, after: after.map((f) => hm(f.firedAt)) }
  })

  it('暂停到明早：过了 19:00 只有「明早」；到第二天 07:00 马上一条', () => {
    const e = env()
    bigHomework(e)
    run(e, ms(THU, '08:00'), ms(THU, '20:00'), 5)
    e.at(THU, '20:00')
    const item = e.rs.list().find((r) => r.kind === 'deadline_risk')!
    const taskId = item.risk!.taskId
    expect(item.risk?.snooze.tonight).toBeNull()
    expect(() => e.rs.snooze(taskId, 'tonight')).toThrow('已经过了今晚')
    expect(e.rs.snooze(taskId, 'morning')).toBe(ms(FRI, '00:00')) // 全天都能排：「几点开始安排」是 00:00
    e.todo.setConfig({ dayStart: '07:00' })
    expect(e.rs.snooze(taskId, 'morning')).toBe(ms(FRI, '07:00'))
    const fired = run(e, ms(THU, '20:05'), ms(FRI, '07:30'), 5).filter((f) => f.kind === 'deadline_risk')
    expect(fired.map((f) => hm(f.firedAt))).toEqual([hm(ms(FRI, '07:00'))])
    evidence.snooze_morning = { snoozedAt: '20:00', fired: fired.map((f) => hm(f.firedAt)) }
  })

  it('风险解除（任务完成）就不再提醒，列表里那条也消失', () => {
    const e = env()
    const t = bigHomework(e)
    run(e, ms(THU, '08:00'), ms(THU, '08:00'))
    e.at(THU, '09:00')
    e.todo.finish(t.id, { done: true })
    expect(e.rs.list()).toEqual([])
    expect(run(e, ms(THU, '09:00'), ms(THU, '20:00'), 5).filter((f) => f.kind === 'deadline_risk')).toEqual([])
  })
})

describe('睡觉时段不打扰（默认 23:00–07:00）', () => {
  it('阶段提醒只记下（quiet）：不发事件、不发系统通知，起床后在列表里看到', () => {
    const e = env()
    report(e)
    // 一段压在睡觉时段里的阶段（排程不会这么排，直接插进库里演示）
    const task = e.todo.saveTask({ title: '读小说', kind: 'flexible', estimateMin: 20 })
    e.db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, ?, ?, 'planned', 0)", task.id, THU, 23 * 60 + 20, 23 * 60 + 40)
    const before = e.events.length
    const fired = run(e, ms(THU, '23:10'), ms(THU, '23:59')).filter((f) => f.title === '读小说')
    expect(fired.map((f) => [f.kind, f.quiet, hm(f.firedAt)])).toEqual([
      ['block_start', true, hm(ms(THU, '23:15'))],
      ['progress_check', true, hm(ms(THU, '23:50'))],
    ])
    expect(e.events.slice(before).filter((x) => x.type === 'reminder')).toEqual([])
    expect(e.notes).toEqual([])
    e.at(FRI, '07:05')
    expect(e.rs.list().filter((r) => r.title === '读小说').map((r) => [r.kind, r.quiet])).toEqual([['progress_check', true]])
    evidence.quiet_block = fired.map((f) => ({ kind: f.kind, quiet: f.quiet, at: hm(f.firedAt) }))
  })

  it('截止风险夜里一条都不发，07:00 只来一条（不把夜里的补出来）', () => {
    const e = env()
    e.at(THU, '20:00')
    e.todo.saveTask({ title: '课程设计', kind: 'homework', deadline: { date: FRI, time: '20:00' }, estimateMin: 2000 })
    const fired = run(e, ms(THU, '20:00'), ms(FRI, '09:00'), 5).filter((f) => f.kind === 'deadline_risk')
    const night = fired.filter((f) => f.firedAt >= ms(THU, '23:00') && f.firedAt < ms(FRI, '07:00'))
    expect(night).toEqual([])
    expect(fired.map((f) => hm(f.firedAt))).toEqual([
      hm(ms(THU, '20:00')),
      hm(ms(THU, '21:00')),
      hm(ms(THU, '22:00')),
      hm(ms(FRI, '07:00')), // 离截止 13 小时：每 1 小时
      hm(ms(FRI, '08:00')),
      hm(ms(FRI, '09:00')),
    ])
    evidence.quiet_risk = fired.map((f) => hm(f.firedAt))
  })
})

describe('重启、睡眠唤醒后恢复：不补发一堆', () => {
  /**
   * 16:00–16:06 开着（发了第 1 段的开始提醒和截止风险），16:06 关掉，21:30 重新打开。
   * 期望：开始提醒一条都不补（都过了开始 5 分钟）；问进度只问「结束 10 分钟到 2 小时」之间的那几段；风险只来一条。
   */
  function restartCase(e: Env, reopen: () => void) {
    report(e)
    // 再加一个明天中午截止、来不及的作业，让截止风险一直在
    e.todo.saveTask({ title: '课程设计', kind: 'homework', deadline: { date: FRI, time: '12:00' }, estimateMin: 1500 })
    const first = run(e, ms(THU, '16:00'), ms(THU, '16:06'))
    expect(first.map((f) => f.kind)).toContain('deadline_risk')
    reopen()
    e.at(THU, '21:30')
    const now = ms(THU, '21:30')
    const expected = e.todo
      .today()
      .blocks.filter((b) => b.status === 'planned')
      .filter((b) => {
        const end = localMs(THU, b.endMin)
        return end + 10 * MIN <= now && now < end + 120 * MIN
      })
      .map((b) => b.id)
      .sort()
    const resumed = e.rs.tick()
    expect(resumed.filter((f) => f.kind === 'block_start' || f.kind === 'class_start')).toEqual([])
    expect(resumed.filter((f) => f.kind === 'deadline_risk')).toHaveLength(1)
    const asked = e.db
      .all<{ ref_id: number }>("SELECT ref_id FROM reminder WHERE kind = 'progress_check' AND fired_at = ?", now)
      .map((r) => r.ref_id)
      .sort()
    expect(asked).toEqual(expected)
    expect(asked.length).toBeGreaterThan(0)
    expect(resumed).toHaveLength(1 + expected.length)
    const again = run(e, ms(THU, '21:31'), ms(THU, '21:59'))
    expect(again).toEqual([])
    return { first, resumed, again }
  }

  it('应用 16:06 关掉、21:30 重新打开：发过的不重发，过期的开始提醒、问进度不补，还在有效期的问进度各问一次，风险只来一条', () => {
    const e = env()
    const { first, resumed, again } = restartCase(e, () => e.restart())
    evidence.restart = {
      beforeClose: first.map((f) => [f.kind, f.title, hm(f.firedAt)]),
      afterReopen: resumed.map((f) => [f.kind, f.title, hm(f.firedAt)]),
      nextHalfHour: again.length,
    }
  })

  it('同一个服务、电脑睡了 5 个多小时（时钟一下跳过去）：结果和重启一样', () => {
    const e = env()
    const { resumed } = restartCase(e, () => {})
    evidence.sleep_wake = resumed.map((f) => [f.kind, f.title, hm(f.firedAt)])
  })

  it('重启时发过的去重键在库里：同一时刻新服务不会再发一遍', () => {
    const e = env()
    run(e, ms(THU, '07:50'), ms(THU, '07:50'))
    e.restart()
    expect(run(e, ms(THU, '07:50'), ms(THU, '08:04'))).toEqual([])
  })
})

describe('提醒列表', () => {
  it('上课提醒在开课 30 分钟后自动消失；14 天前的记录在跨天时清掉', () => {
    const e = env()
    run(e, ms(THU, '07:50'), ms(THU, '07:50'))
    e.at(THU, '08:29')
    expect(e.rs.list().map((r) => r.kind)).toEqual(['class_start'])
    e.at(THU, '08:30')
    expect(e.rs.list()).toEqual([])
    e.setTime(ms(THU, '07:50') + 15 * 24 * HOUR)
    e.rs.tick()
    expect(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM reminder')!.n).toBe(0)
  })

  it('设置：存进库、检查不过抛错；睡觉时段跟着作息', () => {
    const e = env()
    expect(e.rs.setConfig({ classLead: 20, riskMinInterval: 90 })).toMatchObject({ classLead: 20, riskMinInterval: 90, blockLead: 5 })
    expect(e.restart().config()).toMatchObject({ classLead: 20, riskMinInterval: 90 })
    expect(() => e.rs.setConfig({ riskMinInterval: 10 })).toThrow('30–360')
    expect(e.rs.settings().quiet).toEqual({ from: '23:00', to: '07:00' })
    e.todo.setConfig({ dayEnd: '24:00', dayStart: '06:30' })
    expect(e.rs.settings().quiet).toEqual({ from: '00:00', to: '06:30' })
  })

  it('迁移 007：去重键唯一、种类和指向检查、作业删了风险状态跟着删', () => {
    const e = env()
    const ins = (key: string, kind = 'class_start', ref = 'course_slot') =>
      e.db.run('INSERT INTO reminder (dedup_key, kind, ref_kind, ref_id, at, due_at, fired_at, title, body) VALUES (?, ?, ?, 1, 0, 0, 0, ?, ?)', key, kind, ref, 't', 'b')
    ins('k1')
    expect(() => ins('k1')).toThrow()
    expect(() => ins('k2', 'party')).toThrow()
    expect(() => ins('k3', 'class_start', 'room')).toThrow()
    const t = e.todo.saveTask({ title: '作业', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 30 })
    e.rs.snooze(t.id, 'morning')
    e.todo.deleteTask(t.id)
    expect(e.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM risk_alert')!.n).toBe(0)
  })

  it('风险提醒的时刻都对得上：localMs 和 Date 构造一致', () => {
    expect(localMs(THU, 16 * 60 + 10)).toBe(ms(THU, '16:10'))
  })
})
