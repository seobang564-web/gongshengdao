/**
 * 提醒（7 号分支，T-P1-08）：上课前、阶段开始前提醒；阶段结束 10 分钟没勾问进度（每段一次）；
 * 截止风险按动态间隔重复（不短于用户设的最短间隔），可「知道了」「暂停到今晚 / 明早」；截止风险同时发系统通知。
 *
 * 调度：主进程每 30 秒（以及启动、睡眠唤醒时）调一次 tick()。tick 从库里读今天的课、昨天和今天的排程块、
 * 最近一次排程的截止风险（TodoService.lastPlan）、已经发过的提醒，交给纯函数 dueReminders 算出到点的，
 * 写进 reminder 表（一个事务），提交后再发事件 / 系统通知。规则见 app/shared/reminders。
 * 过期的不补发、发过的按去重键不再发：应用重启、电脑睡眠唤醒后按当前状态接着来。
 *
 * 睡觉时段（作息里「几点以后不再安排」→「几点开始安排」）：上课 / 阶段 / 问进度只记下（quiet），不发事件、
 * 不弹；截止风险顺延到起床。桌面的「晚安模式」由 22 号按日程状态做。
 *
 * 这个文件不引用 electron：系统通知由入口传进来的 notify 发；测试里用内存库、假时钟直接测。
 * 日志只记种类、id、是否 quiet，不记课程名、任务名和提醒的话。
 */
import type { AppEvent } from '@shared/events'
import {
  DEFAULT_REMINDER_CONFIG,
  LIST_AFTER_START_MIN,
  MIN,
  dueReminders,
  normalizeReminderConfig,
  quietWindow,
  snoozeTimes,
  templateWriter,
  validateReminderConfig,
  nowOf,
  type DueBlock,
  type DueCourse,
  type DueReminder,
  type ReminderConfig,
  type ReminderItem,
  type ReminderRecordKind,
  type ReminderRecordRef,
  type ReminderSettingsView,
  type ReminderWriter,
  type RiskState,
  type SnoozeUntil,
} from '@shared/reminders'
import { addDays } from '@shared/timetable'
import type { Db } from './db'
import { ScheduleInputError, getScheduleConfig, listBlocks, listTasks } from './db/schedule'
import { getSetting, setSetting } from './db/settings'
import { getDay } from './db/timetable'
import type { TodoService } from './todo'

/** 提醒设置存在 settings 表里的名字 */
export const REMINDER_CONFIG_KEY = 'reminders.config'
/** 提醒记录保留几天 */
export const KEEP_DAYS = 14

export class ReminderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReminderError'
  }
}

interface MiniLog {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
  warn?(tag: string, msg: string, fields?: Record<string, unknown>): void
}

/** 系统通知：返回有没有真的发出去（系统不支持、用户关了就是 false） */
export type Notify = (n: { title: string; body: string; reminderId: number | null }) => boolean

export interface ReminderDeps {
  db: Db
  todo: TodoService
  emit?: (event: AppEvent) => void
  notify?: Notify
  clock?: () => Date
  log?: MiniLog
  writer?: ReminderWriter
}

/** tick 发出（或记下）的一条 */
export interface FiredReminder {
  id: number
  kind: ReminderRecordKind
  quiet: boolean
  title: string
  body: string
  /** 发了系统通知 */
  notified: boolean
  dueAt: number
  firedAt: number
}

interface ReminderRow {
  id: number
  dedup_key: string
  kind: ReminderRecordKind
  ref_kind: ReminderRecordRef
  ref_id: number
  at: number
  due_at: number
  fired_at: number
  quiet: number
  title: string
  body: string
  acked_at: number | null
}

export class ReminderService {
  private readonly db: Db
  private readonly todo: TodoService
  private readonly emit: (event: AppEvent) => void
  private readonly notify: Notify
  private readonly clock: () => Date
  private readonly log: MiniLog | undefined
  private writer: ReminderWriter
  private prunedOn: string | null = null

  constructor(deps: ReminderDeps) {
    this.db = deps.db
    this.todo = deps.todo
    this.emit = deps.emit ?? (() => {})
    this.notify = deps.notify ?? (() => false)
    this.clock = deps.clock ?? (() => new Date())
    this.log = deps.log
    this.writer = deps.writer ?? templateWriter
  }

  /** 11 号：换成「模板 + 人物在聊天里说」的 writer（ProactiveService.writer） */
  setWriter(writer: ReminderWriter): void {
    this.writer = writer
  }

  // —— 设置 ——

  config(): ReminderConfig {
    return normalizeReminderConfig(getSetting(this.db, REMINDER_CONFIG_KEY))
  }

  setConfig(patch: Partial<ReminderConfig>): ReminderConfig {
    const errors = validateReminderConfig(patch)
    if (errors.length) throw new ScheduleInputError(errors.join('；'))
    const next = { ...this.config() }
    for (const key of Object.keys(DEFAULT_REMINDER_CONFIG) as (keyof ReminderConfig)[]) {
      if (key in patch) (next as unknown as Record<string, unknown>)[key] = patch[key]
    }
    setSetting(this.db, REMINDER_CONFIG_KEY, next, this.clock().getTime())
    this.log?.info('reminders', '提醒设置已保存', { keys: Object.keys(patch).length })
    return next
  }

  settings(): ReminderSettingsView {
    return { config: this.config(), defaults: { ...DEFAULT_REMINDER_CONFIG }, quiet: quietWindow(getScheduleConfig(this.db)) }
  }

  // —— 调度 ——

  /** 看一眼：到点的提醒发出去（睡觉时段只记下）；返回这次发出 / 记下的 */
  tick(): FiredReminder[] {
    const nowMs = this.clock().getTime()
    const now = nowOf(nowMs)
    if (this.prunedOn !== now.date) {
      this.db.run('DELETE FROM reminder WHERE fired_at < ?', nowMs - KEEP_DAYS * 24 * 60 * MIN)
      this.prunedOn = now.date
    }
    const config = this.config()
    if (!config.enabled) return []

    const due = dueReminders({
      nowMs,
      config,
      schedule: getScheduleConfig(this.db),
      date: now.date,
      courses: config.classOn ? this.courses(now.date) : [],
      blocks: config.blockOn || config.progressOn ? this.blocks(now.date) : [],
      risks: config.riskOn ? this.risks() : [],
      riskStates: this.riskStates(),
      fired: this.firedKeys(nowMs),
    })
    if (due.length === 0) return []

    const written = this.db.transaction(() => due.map((d) => this.record(d, nowMs)))
    const out: FiredReminder[] = []
    for (const { d, id, body } of written) {
      let notified = false
      if (!d.quiet) {
        this.emit(this.toEvent(d, id))
        if (d.risk && config.systemNotify) {
          notified = this.notify({ title: d.risk.overdue ? `已过截止：${d.title}` : `截止风险：${d.title}`, body, reminderId: id })
        }
      }
      this.log?.info('reminders', d.quiet ? '睡觉时段，只记下了提醒' : '发了提醒', { id, kind: d.kind, notified })
      out.push({ id, kind: d.kind, quiet: d.quiet, title: d.title, body, notified, dueAt: d.dueAt, firedAt: nowMs })
    }
    // 11 号：让人物在聊天里说（异步，生成好了调 rewriteBody）；出错不影响提醒
    if (this.writer.after) {
      for (const { d, id, body } of written) {
        try {
          this.writer.after({ id, kind: d.kind, quiet: d.quiet, draft: d.draft, body })
        } catch (e) {
          this.log?.warn?.('reminders', '文案后续处理出错', { id, err: e instanceof Error ? e.message : String(e) })
        }
      }
    }
    return out
  }

  /** 人物用自己的口吻说了这条提醒（11 号）：提醒条里也换成这句。返回有没有改到 */
  rewriteBody(id: number, body: string): boolean {
    const text = body.trim()
    if (!text) return false
    return this.db.run('UPDATE reminder SET body = ? WHERE id = ?', text.slice(0, 500), id).changes > 0
  }

  private courses(date: string): DueCourse[] {
    return getDay(this.db, date).courses.map((c) => ({
      slotId: c.slotId,
      overrideId: c.override?.id ?? null,
      name: c.name,
      room: c.room,
      startMin: c.startMin,
    }))
  }

  private blocks(date: string): DueBlock[] {
    const tasks = new Map(listTasks(this.db).map((t) => [t.id, t]))
    return listBlocks(this.db, { from: addDays(date, -1), to: date }).flatMap((b) => {
      const t = tasks.get(b.taskId)
      if (!t || b.id === null) return []
      return [{ id: b.id, taskId: b.taskId, title: t.title, date: b.date, startMin: b.startMin, endMin: b.endMin, status: b.status, taskActive: t.status === 'active' }]
    })
  }

  private risks() {
    const tasks = new Map(listTasks(this.db, { status: 'active' }).map((t) => [t.id, t]))
    return this.todo.lastPlan().risks.flatMap((r) => {
      const t = tasks.get(r.taskId)
      return t ? [{ taskId: r.taskId, title: t.title, deadline: r.deadline, remaining: r.remaining, shortfall: r.shortfall, gap: r.gap }] : []
    })
  }

  private riskStates(): Map<number, RiskState> {
    const rows = this.db.all<{ task_id: number; last_at: number | null; snooze_until: number | null }>('SELECT * FROM risk_alert')
    return new Map(rows.map((r) => [r.task_id, { lastAt: r.last_at, snoozeUntil: r.snooze_until }]))
  }

  private firedKeys(nowMs: number): Set<string> {
    // 去重只需要看最近两天的（过了有效期的本来就不会再算到）；已过截止的看 3 天
    const rows = this.db.all<{ dedup_key: string }>('SELECT dedup_key FROM reminder WHERE fired_at >= ?', nowMs - 3 * 24 * 60 * MIN)
    return new Set(rows.map((r) => r.dedup_key))
  }

  private record(d: DueReminder, nowMs: number): { d: DueReminder; id: number; body: string } {
    const body = this.writer.compose(d.draft)
    const r = this.db.run(
      `INSERT INTO reminder (dedup_key, kind, ref_kind, ref_id, at, due_at, fired_at, quiet, title, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.key,
      d.kind,
      d.refKind,
      d.refId,
      d.at,
      d.dueAt,
      nowMs,
      d.quiet ? 1 : 0,
      d.title,
      body,
    )
    if (d.risk) {
      // 发了一次：记下时刻，暂停到点的那次发完就清掉暂停
      this.db.run(
        `INSERT INTO risk_alert (task_id, last_at, snooze_until) VALUES (?, ?, NULL)
         ON CONFLICT (task_id) DO UPDATE SET last_at = excluded.last_at, snooze_until = NULL`,
        d.risk.taskId,
        nowMs,
      )
    }
    return { d, id: r.lastInsertRowid, body }
  }

  private toEvent(d: DueReminder, id: number): AppEvent {
    if (d.risk) {
      return {
        type: 'deadline_risk',
        reminderId: id,
        taskId: d.risk.taskId,
        title: d.title,
        deadline: d.risk.deadline,
        shortfallMinutes: d.risk.shortfall,
        gapMinutes: d.risk.gap,
        overdue: d.risk.overdue,
        level: d.risk.level,
      }
    }
    return {
      type: 'reminder',
      reminderId: id,
      kind: d.kind as 'class_start' | 'block_start' | 'progress_check',
      ref: { kind: d.refKind as 'course_slot' | 'course_override' | 'schedule_block', id: d.refId },
      title: d.title,
      at: d.at,
    }
  }

  // —— 页面 ——

  /**
   * 现在要显示的提醒：没点「知道了」的，并且还有意义——
   *   上课 / 阶段开始：开始后 30 分钟消失；问进度：这一段勾了、没做了（块不在了）、任务完成了就消失；
   *   截止风险：每个作业只留最新一条，风险解除就消失；已过截止：任务完成了就消失。
   * 最新的在前。
   */
  list(): ReminderItem[] {
    const nowMs = this.clock().getTime()
    const now = nowOf(nowMs)
    const rows = this.db.all<ReminderRow>(
      'SELECT * FROM reminder WHERE acked_at IS NULL AND fired_at >= ? ORDER BY fired_at DESC, id DESC',
      nowMs - 3 * 24 * 60 * MIN,
    )
    if (rows.length === 0) return []
    const blockStatus = new Map(
      this.db.all<{ id: number; status: string; task_status: string }>(
        `SELECT b.id, b.status, t.status AS task_status FROM schedule_block b JOIN task t ON t.id = b.task_id`,
      ).map((b) => [b.id, b]),
    )
    const activeTasks = new Set(listTasks(this.db, { status: 'active' }).map((t) => t.id))
    const atRisk = new Set(this.todo.lastPlan().risks.map((r) => r.taskId))
    const states = this.riskStates()
    const snooze = snoozeTimes(now, this.config(), getScheduleConfig(this.db))
    const seenRisk = new Set<number>()
    const out: ReminderItem[] = []
    for (const r of rows) {
      switch (r.kind) {
        case 'class_start':
        case 'block_start':
          if (nowMs >= r.at + LIST_AFTER_START_MIN * MIN) continue
          if (r.kind === 'block_start') {
            const b = blockStatus.get(r.ref_id)
            if (!b || b.task_status !== 'active') continue
          }
          break
        case 'progress_check': {
          const b = blockStatus.get(r.ref_id)
          if (!b || b.status !== 'planned' || b.task_status !== 'active') continue
          break
        }
        case 'deadline_risk':
          if (seenRisk.has(r.ref_id) || !atRisk.has(r.ref_id) || !activeTasks.has(r.ref_id)) continue
          seenRisk.add(r.ref_id)
          break
        case 'deadline_overdue':
          if (!activeTasks.has(r.ref_id)) continue
          break
      }
      out.push({
        id: r.id,
        kind: r.kind,
        refKind: r.ref_kind,
        refId: r.ref_id,
        title: r.title,
        body: r.body,
        at: r.at,
        firedAt: r.fired_at,
        quiet: r.quiet === 1,
        risk: r.kind === 'deadline_risk' ? { taskId: r.ref_id, snooze, snoozedUntil: states.get(r.ref_id)?.snoozeUntil ?? null } : null,
      })
    }
    return out
  }

  /** 「知道了」：只表示收到，不解除风险（开题 4.8）；返回这次有没有改 */
  ack(id: number): boolean {
    const r = this.db.run('UPDATE reminder SET acked_at = ? WHERE id = ? AND acked_at IS NULL', this.clock().getTime(), id)
    if (r.changes) this.log?.info('reminders', '知道了', { id })
    return r.changes > 0
  }

  /**
   * 暂停这个作业的截止风险提醒到今晚 / 明早（开题 4.8）。这个作业还没读的风险提醒一起标成知道了。
   * 返回暂停到的时刻；今晚已经过了抛错。
   */
  snooze(taskId: number, until: SnoozeUntil): number {
    if (until !== 'tonight' && until !== 'morning') throw new ReminderError('暂停到什么时候？')
    const nowMs = this.clock().getTime()
    const times = snoozeTimes(nowOf(nowMs), this.config(), getScheduleConfig(this.db))
    const to = until === 'tonight' ? times.tonight : times.morning
    if (to === null) throw new ReminderError('已经过了今晚的时间，可以暂停到明天早上')
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO risk_alert (task_id, last_at, snooze_until) VALUES (?, NULL, ?)
         ON CONFLICT (task_id) DO UPDATE SET snooze_until = excluded.snooze_until`,
        taskId,
        to,
      )
      this.db.run(
        "UPDATE reminder SET acked_at = ? WHERE kind = 'deadline_risk' AND ref_id = ? AND acked_at IS NULL",
        nowMs,
        taskId,
      )
    })
    this.log?.info('reminders', '暂停了截止风险提醒', { task: taskId, until })
    return to
  }

  /** 诊断页「试发一条系统通知」（手动演示用）；返回有没有发出去 */
  testNotify(): boolean {
    return this.notify({ title: '共生岛 · 试发通知', body: '系统通知能正常弹出。截止风险提醒会这样出现。', reminderId: null })
  }
}
