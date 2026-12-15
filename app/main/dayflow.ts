/**
 * 一天的日程状态（14 号分支）：由课表、待办、作息推出现在是 起床 / 空闲 / 上课 / 学习 / 睡觉（@shared/dayflow 的 dayStateAt），
 * 变了就发 schedule_state 事件（四种 AppEvent 里这一种一直没人发，14 号是它的生产者）。
 *
 * 什么时候算：和提醒共用的 30 秒定时器、启动、睡眠唤醒；待办改了（TodoService.onChange）、课表 / 调课改了也马上算一次。
 * 谁用：PlayerService 按它串场景；桌面页按它切「晚安卡」；调试面板可以强制一个状态（force），也照样发事件。
 * 不引用 electron：时钟、数据从参数来，Vitest 直接测。日志只记状态和原因代号，不记课名、任务名。
 */
import { dayStateAt, minuteToMs, type DayFlowView, type DayStateInfo } from '@shared/dayflow'
import type { AppEvent, ScheduleState } from '@shared/events'
import { clockMin } from '@shared/schedule'
import type { TodayView } from '@shared/todo'
import { todayOf } from '@shared/timetable'
import type { Db } from './db'
import { getScheduleConfig, toNow } from './db/schedule'
import { getDay } from './db/timetable'

interface MiniLog {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
  error?(tag: string, msg: string, fields?: Record<string, unknown>): void
}

export interface DayFlowDeps {
  db: Db
  todo: { today(): TodayView }
  emit: (e: AppEvent) => void
  log?: MiniLog
  clock?: () => Date
}

export class DayFlowService {
  private info: (DayStateInfo & { date: string }) | null = null
  private forced: ScheduleState | null = null
  private lastSent: ScheduleState | null = null
  private listeners: ((v: DayFlowView) => void)[] = []

  constructor(private d: DayFlowDeps) {}

  private clock(): Date {
    return this.d.clock?.() ?? new Date()
  }

  /** 按库里现在的课表、待办、作息算一遍（不发事件） */
  compute(): DayStateInfo & { date: string } {
    const now = toNow(this.clock())
    const cfg = getScheduleConfig(this.d.db)
    const day = getDay(this.d.db, now.date)
    const today = this.d.todo.today()
    const info = dayStateAt({
      now,
      dayStart: clockMin(cfg.dayStart),
      dayEnd: clockMin(cfg.dayEnd),
      courses: day.courses,
      blocks: today.date === now.date ? today.blocks : [],
    })
    return { ...info, date: now.date }
  }

  /** 重算；状态变了（含强制的）发 schedule_state。返回现在的状态 */
  refresh(why = 'tick'): DayFlowView {
    try {
      this.info = this.compute()
    } catch (e) {
      // 课表、待办读不出来：当空闲，不影响别的
      this.d.log?.error?.('dayflow', '算日程状态失败', { why, err: e instanceof Error ? e : new Error(String(e)) })
      const date = todayOf(this.clock())
      this.info = { state: 'idle', since: 0, until: null, why: 'free', date }
    }
    const v = this.view()
    if (v.state !== this.lastSent) {
      this.d.log?.info('dayflow', '日程状态', { from: this.lastSent, to: v.state, why: v.forced ? 'forced' : v.why, trigger: why })
      this.lastSent = v.state
      this.d.emit({ type: 'schedule_state', state: v.state, since: v.since, until: v.until })
      for (const f of this.listeners) f(v)
    }
    return v
  }

  view(): DayFlowView {
    const i = this.info ?? this.compute()
    if (this.forced) {
      const now = this.clock().getTime()
      return { state: this.forced, since: now, until: null, why: 'forced', forced: this.forced }
    }
    return {
      state: i.state,
      since: minuteToMs(i.date, i.since),
      until: i.until === null ? null : minuteToMs(i.date, i.until),
      why: i.why,
      forced: null,
    }
  }

  /** 给 PlayerService：现在的状态（不重算） */
  current(): { state: ScheduleState; forced: ScheduleState | null } {
    const v = this.info || this.forced ? this.view() : this.refresh('first')
    return { state: v.state, forced: v.forced }
  }

  /** 调试面板：强制一个状态（null = 跟日程） */
  force(state: ScheduleState | null): void {
    this.forced = state
    this.refresh('forced')
  }

  onChange(fn: (v: DayFlowView) => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== fn)
    }
  }
}

/**
 * 这次重排是不是因为课表变了：ipc.ts 的 timetable / term / periods、课表导入（timetable_import）、
 * 6 号的调课方案（reschedule_add_override、reschedule_keep_remove_override…）。
 * 是的话主进程顺带推 changed: ['timetable']，桌面页（没有焦点）的今日课程卡、晚安卡重读课表（Windows 12-14 复测）。
 */
export function timetableTouched(reason: string): boolean {
  return /^(timetable|term|periods)/.test(reason) || reason.includes('override')
}
