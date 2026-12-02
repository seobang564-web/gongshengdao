/**
 * 提醒的纯逻辑（7 号分支，app/shared/reminders）：截止风险的档位和间隔、最短间隔、睡觉时段、暂停到今晚 / 明早、
 * 设置检查、到点判断（有效期、去重键）、固定模板。现在几点都是参数，不碰真时钟。
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_REMINDER_CONFIG,
  dueReminders,
  isQuiet,
  localMs,
  normalizeReminderConfig,
  nowOf,
  quietWindow,
  riskInterval,
  riskLevel,
  snoozeTimes,
  templateWriter,
  validateReminderConfig,
  type DueBlock,
  type DueInput,
} from '@shared/reminders'
import { DEFAULT_SCHEDULE_CONFIG } from '@shared/schedule'

const D = '2026-10-22'
const SCHED = DEFAULT_SCHEDULE_CONFIG // 07:00 开始安排，23:00 以后不再安排

describe('截止风险的档位和间隔（开题 4.8）', () => {
  it.each([
    [3000, 1],
    [24 * 60 + 1, 1],
    [24 * 60, 2], // 正好 24 小时算 6–24 档
    [6 * 60 + 1, 2],
    [6 * 60, 3], // 正好 6 小时算 6 小时以内
    [1, 3],
    [0, 3],
    [-30, 3],
  ])('离截止 %i 分钟 → 档位 %i', (left, level) => {
    expect(riskLevel(left)).toBe(level)
  })

  it('间隔 3 小时 / 1 小时 / 30 分钟，不短于用户的最短间隔', () => {
    expect([riskInterval(1, 30), riskInterval(2, 30), riskInterval(3, 30)]).toEqual([180, 60, 30])
    expect([riskInterval(1, 60), riskInterval(2, 60), riskInterval(3, 60)]).toEqual([180, 60, 60])
    expect([riskInterval(1, 240), riskInterval(2, 240), riskInterval(3, 240)]).toEqual([240, 240, 240])
  })
})

describe('睡觉时段 = 作息里「几点以后不再安排」→「几点开始安排」', () => {
  it('默认 23:00 → 07:00，跨午夜', () => {
    expect(quietWindow(SCHED)).toEqual({ from: '23:00', to: '07:00' })
    const q = (h: number, m = 0) => isQuiet(h * 60 + m, SCHED)
    expect([q(22, 59), q(23), q(0), q(3), q(6, 59), q(7), q(12)]).toEqual([false, true, true, true, true, false, false])
  })

  it('一直排到午夜（24:00）：00:00 → 07:00', () => {
    const s = { dayStart: '07:00', dayEnd: '24:00' }
    expect(quietWindow(s)).toEqual({ from: '00:00', to: '07:00' })
    expect([isQuiet(23 * 60 + 30, s), isQuiet(30, s), isQuiet(7 * 60, s)]).toEqual([false, true, false])
  })

  it('全天都能排（00:00 → 24:00）：没有睡觉时段', () => {
    const s = { dayStart: '00:00', dayEnd: '24:00' }
    expect([0, 300, 1439].map((m) => isQuiet(m, s))).toEqual([false, false, false])
  })
})

describe('暂停到今晚 / 明早', () => {
  const at = (date: string, h: number, m = 0) => ({ date, minute: h * 60 + m })
  it('下午：今晚 = 今天 19:00，明早 = 明天 07:00', () => {
    expect(snoozeTimes(at(D, 15), DEFAULT_REMINDER_CONFIG, SCHED)).toEqual({ tonight: localMs(D, 19 * 60), morning: localMs('2026-10-23', 7 * 60) })
  })
  it('过了 19:00 就没有「今晚」', () => {
    expect(snoozeTimes(at(D, 19), DEFAULT_REMINDER_CONFIG, SCHED).tonight).toBeNull()
    expect(snoozeTimes(at(D, 21, 30), DEFAULT_REMINDER_CONFIG, SCHED).morning).toBe(localMs('2026-10-23', 7 * 60))
  })
  it('凌晨 1 点点「明早」= 当天 07:00；「今晚」可以改成 20:30', () => {
    expect(snoozeTimes(at(D, 1), DEFAULT_REMINDER_CONFIG, SCHED).morning).toBe(localMs(D, 7 * 60))
    expect(snoozeTimes(at(D, 20), { eveningAt: '20:30' }, SCHED).tonight).toBe(localMs(D, 20 * 60 + 30))
  })
})

describe('设置检查', () => {
  it('范围外的值报错，合法的不报', () => {
    expect(validateReminderConfig({ classLead: 10, blockLead: 0, riskMinInterval: 30, eveningAt: '19:00', enabled: false })).toEqual([])
    expect(validateReminderConfig({ classLead: 61 })).toHaveLength(1)
    expect(validateReminderConfig({ blockLead: -1 })).toHaveLength(1)
    expect(validateReminderConfig({ riskMinInterval: 20 })).toHaveLength(1)
    expect(validateReminderConfig({ riskMinInterval: 45.5 })).toHaveLength(1)
    expect(validateReminderConfig({ eveningAt: '11:00' })).toHaveLength(1)
    expect(validateReminderConfig({ enabled: 'yes' as unknown as boolean })).toHaveLength(1)
  })
  it('库里的旧值、坏值：用默认值补上', () => {
    expect(normalizeReminderConfig(undefined)).toEqual(DEFAULT_REMINDER_CONFIG)
    expect(normalizeReminderConfig({ classLead: 15, riskMinInterval: 5, junk: 1 })).toEqual({ ...DEFAULT_REMINDER_CONFIG, classLead: 15 })
  })
})

describe('到点判断', () => {
  const base = (nowMin: number, over: Partial<DueInput> = {}): DueInput => ({
    nowMs: localMs(D, nowMin),
    config: DEFAULT_REMINDER_CONFIG,
    schedule: SCHED,
    date: D,
    courses: [],
    blocks: [],
    risks: [],
    riskStates: new Map(),
    fired: new Set(),
    ...over,
  })
  const course = { slotId: 3, overrideId: null, name: '高等数学', room: 'A203', startMin: 8 * 60 }

  it('上课前 10 分钟到开课后 5 分钟之间才发；去重键带日期、时段和开始时间', () => {
    expect(dueReminders(base(7 * 60 + 49, { courses: [course] }))).toEqual([])
    const [r] = dueReminders(base(7 * 60 + 50, { courses: [course] }))
    expect([r.key, r.kind, r.refKind, r.refId, r.quiet]).toEqual([`class:${D}:s3:480`, 'class_start', 'course_slot', 3, false])
    expect(r.draft).toMatchObject({ minutesBefore: 10, start: '08:00' })
    expect(dueReminders(base(8 * 60 + 4, { courses: [course] }))).toHaveLength(1)
    expect(dueReminders(base(8 * 60 + 5, { courses: [course] }))).toEqual([])
    expect(dueReminders(base(7 * 60 + 55, { courses: [course], fired: new Set([r.key]) }))).toEqual([])
  })

  it('调课改了开始时间：去重键变了，按新时间再提醒；补课用调课记录 id', () => {
    const moved = { ...course, startMin: 10 * 60 }
    const [r] = dueReminders(base(9 * 60 + 52, { courses: [moved], fired: new Set([`class:${D}:s3:480`]) }))
    expect(r.key).toBe(`class:${D}:s3:600`)
    const [m] = dueReminders(base(9 * 60 + 52, { courses: [{ ...moved, slotId: null, overrideId: 9 }] }))
    expect([m.refKind, m.refId, m.key]).toEqual(['course_override', 9, `class:${D}:o9:600`])
  })

  it('问进度：结束后 10 分钟到 2 小时之间；勾掉了的、任务完成了的不问', () => {
    const b: DueBlock = { id: 5, taskId: 1, title: '实验报告', date: D, startMin: 16 * 60 + 10, endMin: 17 * 60 + 10, status: 'planned', taskActive: true }
    const at = (min: number, block: DueBlock = b) => dueReminders(base(min, { blocks: [block] })).filter((x) => x.kind === 'progress_check')
    expect(at(17 * 60 + 19)).toEqual([])
    expect(at(17 * 60 + 20).map((x) => x.key)).toEqual(['progress:5'])
    expect(at(19 * 60 + 9)).toHaveLength(1)
    expect(at(19 * 60 + 10)).toEqual([])
    expect(at(17 * 60 + 30, { ...b, status: 'done' })).toEqual([])
    expect(at(17 * 60 + 30, { ...b, taskActive: false })).toEqual([])
  })

  it('睡觉时段：阶段提醒照记但 quiet；截止风险一条都不出', () => {
    const b = { id: 7, taskId: 1, title: '读书', date: D, startMin: 23 * 60 + 20, endMin: 23 * 60 + 40, status: 'planned' as const, taskActive: true }
    const risk = { taskId: 2, title: '作业', deadline: { date: '2026-10-23', time: '18:00' }, remaining: 300, shortfall: 120, gap: 60 }
    const out = dueReminders(base(23 * 60 + 15, { blocks: [b], risks: [risk] }))
    expect(out.map((x) => [x.kind, x.quiet])).toEqual([['block_start', true]])
  })

  it('截止风险：第一次马上发；之后按间隔；暂停期间不发，暂停到点马上发；过了截止只说一次', () => {
    const risk = { taskId: 2, title: '作业', deadline: { date: D, time: '22:00' }, remaining: 300, shortfall: 120, gap: 60 }
    const kinds = (min: number, state?: { lastAt: number | null; snoozeUntil: number | null }, fired = new Set<string>()) =>
      dueReminders(base(min, { risks: [risk], riskStates: new Map(state ? [[2, state]] : []), fired })).map((x) => [x.kind, x.risk?.level])
    expect(kinds(12 * 60)).toEqual([['deadline_risk', 2]]) // 离截止 10 小时
    expect(kinds(12 * 60 + 59, { lastAt: localMs(D, 12 * 60), snoozeUntil: null })).toEqual([])
    expect(kinds(13 * 60, { lastAt: localMs(D, 12 * 60), snoozeUntil: null })).toEqual([['deadline_risk', 2]])
    expect(kinds(17 * 60, { lastAt: localMs(D, 16 * 60 + 30), snoozeUntil: null })).toEqual([['deadline_risk', 3]]) // 5 小时内每 30 分钟
    expect(kinds(18 * 60, { lastAt: localMs(D, 12 * 60), snoozeUntil: localMs(D, 19 * 60) })).toEqual([])
    expect(kinds(19 * 60, { lastAt: localMs(D, 18 * 60 + 50), snoozeUntil: localMs(D, 19 * 60) })).toEqual([['deadline_risk', 3]])
    expect(kinds(22 * 60 + 1, { lastAt: localMs(D, 21 * 60 + 50), snoozeUntil: null })).toEqual([['deadline_overdue', 3]])
    expect(kinds(22 * 60 + 30, { lastAt: localMs(D, 22 * 60 + 1), snoozeUntil: null }, new Set([`overdue:2:${D} 22:00`]))).toEqual([])
  })

  it('总开关、单项开关关了不发', () => {
    const input = base(7 * 60 + 50, { courses: [course] })
    expect(dueReminders({ ...input, config: { ...DEFAULT_REMINDER_CONFIG, enabled: false } })).toEqual([])
    expect(dueReminders({ ...input, config: { ...DEFAULT_REMINDER_CONFIG, classOn: false } })).toEqual([])
  })
})

describe('固定模板', () => {
  it('五种提醒各一句', () => {
    const w = templateWriter.compose
    expect(w({ kind: 'class_start', title: '高等数学', room: 'A203', start: '08:00', minutesBefore: 10 })).toBe('10 分钟后上高等数学（A203），08:00 开始。')
    expect(w({ kind: 'block_start', title: '实验报告', start: '16:10', end: '17:10', minutesBefore: 0 })).toBe('该开始「实验报告」了（16:10–17:10）。')
    expect(w({ kind: 'progress_check', title: '实验报告', start: '16:10', end: '17:10' })).toContain('这一段结束了，做得怎么样？')
    expect(w({ kind: 'deadline_risk', title: '实验报告', deadline: { date: '2026-10-23', time: '18:00' }, shortfall: 40, gap: 40, minutesLeft: 900, level: 2 })).toBe(
      '「实验报告」10 月 23 日 18:00 截止，按现在的安排截止前还差 40 分钟排不进去，今天至少要再推进 40 分钟。',
    )
    expect(w({ kind: 'deadline_risk', title: '课程设计', deadline: { date: '2026-10-24', time: '22:00' }, shortfall: 4100, gap: 3000, minutesLeft: 3720, level: 1 })).toBe(
      '「课程设计」10 月 24 日 22:00 截止，按现在的安排截止前还差 68 小时 20 分钟排不进去，今天能推进多少就推进多少。',
    )
    expect(w({ kind: 'deadline_overdue', title: '实验报告', deadline: { date: '2026-10-23', time: '18:00' }, remaining: 90 })).toBe(
      '「实验报告」已经过了截止（10 月 23 日 18:00），还剩 1 小时 30 分钟没做完。',
    )
  })

  it('时间换算：localMs ↔ nowOf 往返', () => {
    expect(nowOf(localMs(D, 23 * 60 + 59))).toEqual({ date: D, minute: 1439 })
    expect(nowOf(localMs(D, 1440 + 5))).toEqual({ date: '2026-10-23', minute: 5 })
  })
})
