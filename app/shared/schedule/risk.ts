/**
 * 截止风险（开题报告 4.8，SPEC-SC-4）。
 *
 * 对每个没做完的作业算两个数：
 *   shortfall = 剩余耗时 − 截止前已经安排的分钟数（保留的未勾选块 + 这次新排的）
 *               「按现在的安排截止前还差多少」，> 0 就算有风险，deadline_risk 事件用它
 *   gap       = 剩余耗时 − 保留的未勾选块 − 现在到截止前的空闲（只扣课程、作息、缓冲）
 *               开题 4.8 的公式，是下限（还没算被别的任务占掉的、太短放不下一段的），提醒文案用
 * 新排的块都在空闲里，所以 shortfall ≥ gap：gap > 0 时一定有风险。
 * 已经过了截止的作业：overdue = true，shortfall = 剩余耗时。
 * 截止在排程终点之后（超过 horizonDays）的作业这次不判。
 */
import { dayNumber, type DateStr } from '../timetable'
import { clockMin } from './free'
import { clip, total } from './interval'
import type { Block, DeadlineRisk, PlannedBlock, Span, Task } from './types'

/** 绝对分钟 = 日序号 × 1440 + 当天第几分钟 */
export function absMin(date: DateStr, minute: number): number {
  return dayNumber(date) * 1440 + minute
}

/** 作业截止的绝对分钟 */
export function deadlineAbs(t: Task): number {
  if (!t.deadline) throw new RangeError(`任务 ${t.id} 没有截止时间`)
  return absMin(t.deadline.date, clockMin(t.deadline.time))
}

/** 块在 limit（绝对分钟）之前的那部分有几分钟 */
export function minutesBefore(b: Block, limit: number): number {
  const s = absMin(b.date, b.startMin)
  const e = absMin(b.date, b.endMin)
  return Math.max(0, Math.min(e, limit) - s)
}

export interface RiskContext {
  nowAbs: number
  horizon: DateStr[]
  /** 每天的空闲（只扣课程、作息、缓冲；今天从当前时刻起） */
  baseFree: Map<DateStr, Span[]>
  /** 保留下来的块（全部日期的） */
  kept: Block[]
  /** 这次新排的块 */
  placed: PlannedBlock[]
}

export function deadlineRisks(homework: readonly Task[], ctx: RiskContext): DeadlineRisk[] {
  const last = ctx.horizon[ctx.horizon.length - 1]
  const out: DeadlineRisk[] = []
  for (const t of homework) {
    if (t.kind !== 'homework' || !t.deadline || t.remainingMin <= 0) continue
    const dl = deadlineAbs(t)
    const overdue = dl <= ctx.nowAbs
    if (!overdue && t.deadline.date > last) continue

    const pending = ctx.kept
      .filter((b) => b.taskId === t.id && b.status === 'planned')
      .reduce((n, b) => n + minutesBefore(b, dl), 0)
    const fresh = ctx.placed.filter((b) => b.taskId === t.id).reduce((n, b) => n + minutesBefore(b, dl), 0)
    const planned = pending + fresh

    let freeBeforeDeadline = 0
    if (!overdue) {
      for (const date of ctx.horizon) {
        if (date > t.deadline.date) break
        const lim = date === t.deadline.date ? clockMin(t.deadline.time) : 1440
        freeBeforeDeadline += total(clip(ctx.baseFree.get(date) ?? [], 0, lim))
      }
    }
    const shortfall = overdue ? t.remainingMin : Math.max(0, t.remainingMin - planned)
    if (shortfall <= 0) continue
    out.push({
      taskId: t.id,
      deadline: { ...t.deadline },
      remaining: t.remainingMin,
      planned,
      shortfall,
      freeBeforeDeadline,
      gap: t.remainingMin - pending - freeBeforeDeadline,
      overdue,
    })
  }
  return out
}

