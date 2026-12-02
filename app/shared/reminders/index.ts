/**
 * 提醒（7 号分支，T-P1-08）：主进程、页面、测试共用的纯逻辑。
 *
 * 调度模型：主进程不预先排一堆定时器，而是每隔一会儿（以及启动、睡眠唤醒时）调一次 dueReminders，
 * 「按现在的状态，有哪些提醒到点了、还没发过、还没过期」。函数里没有 Date.now()、没有随机数，
 * 现在几点从参数传进来，测试里拨假时钟就行。
 *
 *   上课前       开课前 classLead 分钟；开课后 5 分钟还没发就不发了
 *   阶段开始前   阶段开始前 blockLead 分钟；开始后 5 分钟还没发就不发了
 *   问进度       阶段结束 10 分钟后还没勾（开题 4.7）；结束 2 小时后还没发就不发了；每段只问一次
 *   截止风险     风险还在，距上次提醒 ≥ max(动态间隔, 用户最短间隔)（开题 4.8）；暂停期间不发，暂停到点马上发一次
 *   已过截止     有风险的作业过了截止还没做完：只说一次（截止后 24 小时内）
 *
 * 睡觉时段 = 作息里「几点以后不再安排」到「几点开始安排」（用户 12-02 定的）：
 *   上课 / 阶段 / 问进度只记下来（quiet），不发事件、不弹；截止风险顺延到起床，到时只发一次。
 * 过期的不补发、发过的按去重键不再发，所以应用重启、电脑睡眠唤醒后按当前状态接着来，不会一下子补出一堆。
 */
import { isDateStr, type Clock, type DateStr } from '../timetable'
import { clockMin, isScheduleClock, minClock } from '../schedule/free'
import type { Now, ScheduleConfig } from '../schedule/types'
import type { DeadlineRiskLevel, ReminderRefKind } from '../events'

// —— 设置 ——

export interface ReminderConfig {
  /** 总开关：关了什么提醒都不发（也不记） */
  enabled: boolean
  classOn: boolean
  /** 上课前几分钟提醒（0–60） */
  classLead: number
  blockOn: boolean
  /** 阶段开始前几分钟提醒（0–60） */
  blockLead: number
  /** 阶段结束 10 分钟还没勾就问进度 */
  progressOn: boolean
  riskOn: boolean
  /** 截止风险两次提醒之间至少隔多少分钟（30–360） */
  riskMinInterval: number
  /** 「暂停到今晚」的「今晚」从几点算 */
  eveningAt: Clock
  /** 截止风险同时发系统通知 */
  systemNotify: boolean
}

export const DEFAULT_REMINDER_CONFIG: ReminderConfig = {
  enabled: true,
  classOn: true,
  classLead: 10,
  blockOn: true,
  blockLead: 5,
  progressOn: true,
  riskOn: true,
  riskMinInterval: 30,
  eveningAt: '19:00',
  systemNotify: true,
}

export const LEAD_RANGE = [0, 60] as const
export const RISK_MIN_INTERVAL_RANGE = [30, 360] as const

const BOOL_KEYS = ['enabled', 'classOn', 'blockOn', 'progressOn', 'riskOn', 'systemNotify'] as const

/** 检查设置的改动；返回给人看的错误列表，空数组 = 没问题 */
export function validateReminderConfig(patch: Partial<ReminderConfig>): string[] {
  const errors: string[] = []
  if (typeof patch !== 'object' || patch === null) return ['提醒设置的格式不对']
  const int = (v: unknown, [a, b]: readonly [number, number]) => typeof v === 'number' && Number.isInteger(v) && v >= a && v <= b
  for (const k of BOOL_KEYS) {
    if (k in patch && typeof patch[k] !== 'boolean') errors.push(`「${k}」应该是开或关`)
  }
  if ('classLead' in patch && !int(patch.classLead, LEAD_RANGE)) errors.push('上课前提醒要在 0–60 分钟之间')
  if ('blockLead' in patch && !int(patch.blockLead, LEAD_RANGE)) errors.push('阶段开始前提醒要在 0–60 分钟之间')
  if ('riskMinInterval' in patch && !int(patch.riskMinInterval, RISK_MIN_INTERVAL_RANGE)) {
    errors.push('截止风险的最短间隔要在 30–360 分钟之间')
  }
  if ('eveningAt' in patch) {
    const ok = isScheduleClock(patch.eveningAt) && clockMin(patch.eveningAt) >= 12 * 60 && clockMin(patch.eveningAt) < 24 * 60
    if (!ok) errors.push('「今晚」要在 12:00–23:59 之间')
  }
  return errors
}

/** 库里存的设置（可能缺项、可能是旧版本）→ 完整的设置；不认识或不合法的项用默认值 */
export function normalizeReminderConfig(raw: unknown): ReminderConfig {
  const out: ReminderConfig = { ...DEFAULT_REMINDER_CONFIG }
  if (typeof raw !== 'object' || raw === null) return out
  for (const key of Object.keys(DEFAULT_REMINDER_CONFIG) as (keyof ReminderConfig)[]) {
    const v = (raw as Record<string, unknown>)[key]
    if (v !== undefined && validateReminderConfig({ [key]: v } as Partial<ReminderConfig>).length === 0) {
      ;(out as unknown as Record<string, unknown>)[key] = v
    }
  }
  return out
}

// —— 时间 ——

/** 当地日期 + 当天第几分钟 → 毫秒时间戳（按本机时区；第几分钟可以超过 1440 或是负数，会进位到前后几天） */
export function localMs(date: DateStr, minute: number): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 0, minute).getTime()
}

const p2 = (n: number) => String(n).padStart(2, '0')

/** 毫秒时间戳 → 当地日期 + 当天第几分钟 */
export function nowOf(ms: number): Now {
  const t = new Date(ms)
  return { date: `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`, minute: t.getHours() * 60 + t.getMinutes() }
}

export const MIN = 60_000
export const HOUR = 60 * MIN

/** 开始后多久还没发就不发了（上课前、阶段开始前） */
export const START_GRACE_MIN = 5
/** 阶段结束后多久问进度（开题 4.7） */
export const PROGRESS_DELAY_MIN = 10
/** 阶段结束后多久还没问就不问了（应用关着、电脑睡着错过的） */
export const PROGRESS_EXPIRE_MIN = 120
/** 截止后多久还没说「已过截止」就不说了 */
export const OVERDUE_EXPIRE_MIN = 24 * 60
/** 提醒列表里，上课 / 阶段开始的提醒在开始后多久自动消失 */
export const LIST_AFTER_START_MIN = 30

/**
 * 截止风险的档位（开题 4.8）：离截止 > 24 小时 = 1，6–24 小时 = 2，≤ 6 小时（含已过截止）= 3。
 * 正好 24 小时算 2，正好 6 小时算 3。
 */
export function riskLevel(minutesLeft: number): DeadlineRiskLevel {
  if (minutesLeft > 24 * 60) return 1
  if (minutesLeft > 6 * 60) return 2
  return 3
}

/** 每档的动态间隔（分钟） */
export const RISK_LEVEL_INTERVAL: Record<DeadlineRiskLevel, number> = { 1: 180, 2: 60, 3: 30 }

/** 实际间隔 = max(动态间隔, 用户最短间隔) */
export function riskInterval(level: DeadlineRiskLevel, minInterval: number): number {
  return Math.max(RISK_LEVEL_INTERVAL[level], minInterval)
}

/** 睡觉时段：作息里「几点以后不再安排」→「几点开始安排」（跨午夜） */
export interface QuietWindow {
  from: Clock
  to: Clock
}

export function quietWindow(schedule: Pick<ScheduleConfig, 'dayStart' | 'dayEnd'>): QuietWindow {
  return { from: schedule.dayEnd === '24:00' ? '00:00' : schedule.dayEnd, to: schedule.dayStart }
}

/** 当天第几分钟是不是在睡觉时段里 */
export function isQuiet(minute: number, schedule: Pick<ScheduleConfig, 'dayStart' | 'dayEnd'>): boolean {
  const end = clockMin(schedule.dayEnd)
  const start = clockMin(schedule.dayStart)
  if (end > start) return minute >= end || minute < start
  // 不再安排的时刻在开始安排之前（设置检查不允许，这里兜底）：中间那段是睡觉
  return minute >= end && minute < start
}

/** 「暂停到今晚 / 明早」各到几点；今晚已经过了就是 null */
export interface SnoozeTimes {
  tonight: number | null
  morning: number
}

/**
 * 今晚 = 今天的 eveningAt（现在已经过了就没有这个选项）；
 * 明早 = 下一次「几点开始安排」（凌晨点就是当天早上那次）。
 */
export function snoozeTimes(
  now: Now,
  config: Pick<ReminderConfig, 'eveningAt'>,
  schedule: Pick<ScheduleConfig, 'dayStart'>,
): SnoozeTimes {
  const evening = clockMin(config.eveningAt)
  const wake = clockMin(schedule.dayStart)
  return {
    tonight: now.minute < evening ? localMs(now.date, evening) : null,
    morning: now.minute < wake ? localMs(now.date, wake) : localMs(now.date, wake + 1440),
  }
}

// —— 到点的提醒 ——

/** reminder 表里的种类：事件的三种提醒 + 截止风险 + 已过截止 */
export const REMINDER_RECORD_KINDS = ['class_start', 'block_start', 'progress_check', 'deadline_risk', 'deadline_overdue'] as const
export type ReminderRecordKind = (typeof REMINDER_RECORD_KINDS)[number]
export type ReminderRecordRef = ReminderRefKind | 'task'

/** 今天的一节课（getDay 叠加调课以后的） */
export interface DueCourse {
  slotId: number | null
  /** 补课的调课记录 id（slotId 是 null 时用它） */
  overrideId: number | null
  name: string
  room: string
  startMin: number
}

export interface DueBlock {
  id: number
  taskId: number
  title: string
  date: DateStr
  startMin: number
  endMin: number
  status: 'planned' | 'done'
  /** 任务还在进行（没完成、没归档） */
  taskActive: boolean
}

export interface DueRisk {
  taskId: number
  title: string
  deadline: { date: DateStr; time: Clock }
  remaining: number
  shortfall: number
  gap: number
}

export interface RiskState {
  lastAt: number | null
  snoozeUntil: number | null
}

export interface DueInput {
  nowMs: number
  config: ReminderConfig
  schedule: Pick<ScheduleConfig, 'dayStart' | 'dayEnd'>
  /** 今天的课；date 是今天 */
  date: DateStr
  courses: DueCourse[]
  /** 昨天和今天的块（问进度可能跨午夜） */
  blocks: DueBlock[]
  risks: DueRisk[]
  riskStates: ReadonlyMap<number, RiskState>
  /** 已经发过（或记过）的去重键 */
  fired: ReadonlySet<string>
}

/** 交给文案生成（ReminderWriter）的内容：只有结构化的数据，不含现成的句子 */
export type ReminderDraft =
  | { kind: 'class_start'; title: string; room: string; start: Clock; minutesBefore: number }
  | { kind: 'block_start'; title: string; start: Clock; end: Clock; minutesBefore: number }
  | { kind: 'progress_check'; title: string; start: Clock; end: Clock }
  | { kind: 'deadline_risk'; title: string; deadline: { date: DateStr; time: Clock }; shortfall: number; gap: number; minutesLeft: number; level: DeadlineRiskLevel }
  | { kind: 'deadline_overdue'; title: string; deadline: { date: DateStr; time: Clock }; remaining: number }

export interface DueReminder {
  key: string
  kind: ReminderRecordKind
  refKind: ReminderRecordRef
  refId: number
  /** 按规则该发的时刻 */
  dueAt: number
  /** 被提醒的那件事的时刻：开始（问进度是结束，风险是截止） */
  at: number
  /** 睡觉时段：只记下来，不发事件、不弹 */
  quiet: boolean
  title: string
  draft: ReminderDraft
  /** 截止风险 / 已过截止才有 */
  risk?: { taskId: number; level: DeadlineRiskLevel; shortfall: number; gap: number; deadline: number; overdue: boolean }
}

/** 按现在的状态，哪些提醒到点了（还没发过、还没过期）。顺序：上课、阶段开始、问进度、截止风险 */
export function dueReminders(input: DueInput): DueReminder[] {
  const { nowMs, config: cfg, schedule } = input
  if (!cfg.enabled) return []
  const now = nowOf(nowMs)
  const quiet = isQuiet(now.minute, schedule)
  const out: DueReminder[] = []
  const window = (fireAt: number, expireAt: number) => fireAt <= nowMs && nowMs < expireAt
  const minutesUntil = (at: number) => Math.max(0, Math.round((at - nowMs) / MIN))

  if (cfg.classOn) {
    for (const c of input.courses) {
      const ref: [ReminderRecordRef, number] | null =
        c.slotId !== null ? ['course_slot', c.slotId] : c.overrideId !== null ? ['course_override', c.overrideId] : null
      if (!ref) continue
      const at = localMs(input.date, c.startMin)
      const dueAt = at - cfg.classLead * MIN
      const key = `class:${input.date}:${ref[0] === 'course_slot' ? 's' : 'o'}${ref[1]}:${c.startMin}`
      if (input.fired.has(key) || !window(dueAt, at + START_GRACE_MIN * MIN)) continue
      out.push({
        key,
        kind: 'class_start',
        refKind: ref[0],
        refId: ref[1],
        dueAt,
        at,
        quiet,
        title: c.name,
        draft: { kind: 'class_start', title: c.name, room: c.room, start: minClock(c.startMin), minutesBefore: minutesUntil(at) },
      })
    }
  }

  const live = input.blocks.filter((b) => b.status === 'planned' && b.taskActive)
  if (cfg.blockOn) {
    for (const b of live) {
      if (b.date !== input.date) continue
      const at = localMs(b.date, b.startMin)
      const dueAt = at - cfg.blockLead * MIN
      const key = `block_start:${b.id}`
      if (input.fired.has(key) || !window(dueAt, at + START_GRACE_MIN * MIN)) continue
      out.push({
        key,
        kind: 'block_start',
        refKind: 'schedule_block',
        refId: b.id,
        dueAt,
        at,
        quiet,
        title: b.title,
        draft: { kind: 'block_start', title: b.title, start: minClock(b.startMin), end: minClock(b.endMin), minutesBefore: minutesUntil(at) },
      })
    }
  }

  if (cfg.progressOn) {
    for (const b of live) {
      const at = localMs(b.date, b.endMin)
      const dueAt = at + PROGRESS_DELAY_MIN * MIN
      const key = `progress:${b.id}`
      if (input.fired.has(key) || !window(dueAt, at + PROGRESS_EXPIRE_MIN * MIN)) continue
      out.push({
        key,
        kind: 'progress_check',
        refKind: 'schedule_block',
        refId: b.id,
        dueAt,
        at,
        quiet,
        title: b.title,
        draft: { kind: 'progress_check', title: b.title, start: minClock(b.startMin), end: minClock(b.endMin) },
      })
    }
  }

  // 截止风险：睡觉时段里一条都不发，顺延到起床（不记 quiet，免得夜里每半小时记一条）
  if (cfg.riskOn && !quiet) {
    for (const r of input.risks) {
      if (r.shortfall <= 0) continue
      const deadline = localMs(r.deadline.date, clockMin(r.deadline.time))
      const minutesLeft = Math.floor((deadline - nowMs) / MIN)
      const state = input.riskStates.get(r.taskId) ?? { lastAt: null, snoozeUntil: null }
      if (state.snoozeUntil !== null && nowMs < state.snoozeUntil) continue

      if (deadline <= nowMs) {
        // 已过截止：只说一次
        const key = `overdue:${r.taskId}:${r.deadline.date} ${r.deadline.time}`
        if (input.fired.has(key) || nowMs >= deadline + OVERDUE_EXPIRE_MIN * MIN) continue
        out.push({
          key,
          kind: 'deadline_overdue',
          refKind: 'task',
          refId: r.taskId,
          dueAt: deadline,
          at: deadline,
          quiet: false,
          title: r.title,
          draft: { kind: 'deadline_overdue', title: r.title, deadline: r.deadline, remaining: r.remaining },
          risk: { taskId: r.taskId, level: 3, shortfall: r.shortfall, gap: r.gap, deadline, overdue: true },
        })
        continue
      }

      const level = riskLevel(minutesLeft)
      let dueAt: number
      if (state.snoozeUntil !== null) dueAt = state.snoozeUntil // 暂停到点：马上发一次
      else if (state.lastAt === null) dueAt = nowMs
      else dueAt = state.lastAt + riskInterval(level, cfg.riskMinInterval) * MIN
      if (dueAt > nowMs) continue
      out.push({
        key: `risk:${r.taskId}:${nowMs}`,
        kind: 'deadline_risk',
        refKind: 'task',
        refId: r.taskId,
        dueAt,
        at: deadline,
        quiet: false,
        title: r.title,
        draft: { kind: 'deadline_risk', title: r.title, deadline: r.deadline, shortfall: r.shortfall, gap: r.gap, minutesLeft, level },
        risk: { taskId: r.taskId, level, shortfall: r.shortfall, gap: r.gap, deadline, overdue: false },
      })
    }
  }
  return out
}

// —— 文案 ——

/**
 * 把提醒内容写成一句话。现在是固定模板（templateWriter）；11 号分支（主动消息）换成让人物按人设说，
 * 只要换掉这个接口的实现（模型生成是异步的：可以先用模板发出去，生成好了再改写库里的 body）。
 */
export interface ReminderWriter {
  compose(draft: ReminderDraft): string
  /**
   * 发出（或记下）一条以后调（11 号：让人物在聊天里用自己的口吻说，生成好再调 ReminderService.rewriteBody）。
   * 在写库的事务提交、事件发完以后调；出错不影响提醒本身。
   */
  after?(fired: { id: number; kind: ReminderRecordKind; quiet: boolean; draft: ReminderDraft; body: string }): void
}

function durationText(min: number): string {
  if (min < 60) return `${min} 分钟`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`
}

function deadlineText(d: { date: DateStr; time: Clock }): string {
  if (!isDateStr(d.date)) return `${d.date} ${d.time}`
  const [, m, day] = d.date.split('-').map(Number)
  return `${m} 月 ${day} 日 ${d.time}`
}

export const templateWriter: ReminderWriter = {
  compose(d) {
    switch (d.kind) {
      case 'class_start': {
        const where = d.room ? `（${d.room}）` : ''
        return d.minutesBefore > 0
          ? `${d.minutesBefore} 分钟后上${d.title}${where}，${d.start} 开始。`
          : `${d.title}${where}要开始了。`
      }
      case 'block_start':
        return d.minutesBefore > 0
          ? `${d.minutesBefore} 分钟后开始「${d.title}」（${d.start}–${d.end}）。`
          : `该开始「${d.title}」了（${d.start}–${d.end}）。`
      case 'progress_check':
        return `「${d.title}」${d.start}–${d.end} 这一段结束了，做得怎么样？做完了就勾掉，没做也告诉我一声。`
      case 'deadline_risk': {
        // 开题 4.8 的说法是「今晚至少需要推进 40 分钟」；差得太多（4 小时以上）时报一个数没意义，换个说法
        const advice = d.shortfall <= 240 ? `今天至少要再推进 ${durationText(d.shortfall)}` : '今天能推进多少就推进多少'
        return `「${d.title}」${deadlineText(d.deadline)} 截止，按现在的安排截止前还差 ${durationText(d.shortfall)}排不进去，${advice}。`
      }
      case 'deadline_overdue':
        return `「${d.title}」已经过了截止（${deadlineText(d.deadline)}），还剩 ${durationText(d.remaining)}没做完。`
    }
  },
}

// —— 页面看到的 ——

/** 提醒列表里的一条（reminders:list） */
export interface ReminderItem {
  id: number
  kind: ReminderRecordKind
  refKind: ReminderRecordRef
  refId: number
  title: string
  body: string
  at: number
  firedAt: number
  /** 睡觉时段记下的 */
  quiet: boolean
  /** 截止风险才有：任务 id、能暂停到几点、现在暂停到几点 */
  risk: { taskId: number; snooze: SnoozeTimes; snoozedUntil: number | null } | null
}

/** 设置页要的 */
export interface ReminderSettingsView {
  config: ReminderConfig
  defaults: ReminderConfig
  /** 睡觉时段（来自作息，只读） */
  quiet: QuietWindow
}

export type SnoozeUntil = 'tonight' | 'morning'
