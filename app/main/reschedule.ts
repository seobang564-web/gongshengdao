/**
 * 临时活动与重排确认（6 号分支，T-P1-07，开题报告 4.6、5.4，SPEC-SC-6）。
 *
 * 凡是会挪动已有安排的改动（加 / 删临时活动、加 / 撤销调课、每日必做减量、标红的段重新安排）都走这里：
 *   propose(改动)   在一个一定回滚的保存点里（db.peek）把改动写进库、重排，和库里现在的块比出方案，然后回滚——库里什么都不变。
 *                   方案放在内存里（1 小时过期，最多 20 个），返回给页面出三行卡片。
 *   confirm(id)     「确认调整」：按现在的时刻重算一遍，结果和卡片上一样才写（改动 + 重排，一个事务）；
 *                   不一样（时间过去了、别处改了任务）就不写，带回新方案让用户再看一眼。
 *   keep(id)        「暂不调整」：改动照样写（班会照样要开），方案里要挪的段原地钉住（pinned），以后重排都不动它，
 *                   冲突的在待办卡上标红。减量、重新安排的「暂不调整」什么都不写。
 *   discard(id)     「放弃」：什么都不写（比如不加这条班会了）。
 * 方案里什么都不用挪时 needsConfirm = false，页面直接 confirm（5.4：add_event 没有冲突时当新增类处理）。
 *
 * 14 号分支的聊天工具 add_event / report_course_change / reduce_daily 直接调 propose，出同样的卡片，
 * 用户点按钮再调 confirm / keep / discard；卡片文案用 @shared/reschedule 的 proposalLines。
 *
 * 这个文件不引用 electron：测试里用内存库、假时钟直接测（tests/reschedule-*.test.ts）。日志只记动作、id 和条数。
 */
import { randomUUID } from 'node:crypto'
import {
  CAUSE_LABELS,
  blocksToPin,
  diffProposal,
  sameOutcome,
  slotText,
  type Applied,
  type Change,
  type ConfirmResult,
  type KeepResult,
  type Proposal,
  type ProposalBody,
  type ProposalOrigin,
} from '@shared/reschedule'
import { clockMin, dayBusy, findConflicts, onWeekday, planSchedule, spanText, validateEventInput, type Now, type PlanInput, type PlanResult } from '@shared/schedule'
import { dayText, isDateStr, type DateStr } from '@shared/timetable'
import type { Db } from './db'
import { addOverride, getOverride, listOverrides, previewOverride, removeOverride } from './db/overrides'
import {
  ScheduleInputError,
  addEvent,
  buildPlanInput,
  getEvent,
  getScheduleConfig,
  getTask,
  listReductions,
  listRoutine,
  listTasks,
  removeEvent,
  setPinned,
  setReduction,
  toNow,
} from './db/schedule'
import { getDay } from './db/timetable'
import type { TodoService } from './todo'

interface MiniLog {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
}

export interface RescheduleDeps {
  db: Db
  /** 写库走它的 commit（改库 + 重排一个事务，记下最近的排程结果） */
  todo: TodoService
  clock?: () => Date
  log?: MiniLog
  /** 方案多久过期（毫秒），默认 1 小时 */
  ttlMs?: number
}

const MAX_KEEP = 20
const MAX_MIN = 6000

/** 把改动写进库以后，给方案用的说明 */
interface Effect {
  cause: { label: string; text: string }
  warnings: string[]
  applied: Applied
  focus?: number[]
  reduce?: ProposalBody['reduce']
}

export class RescheduleService {
  private readonly db: Db
  private readonly todo: TodoService
  private readonly clock: () => Date
  private readonly log: MiniLog | undefined
  private readonly ttl: number
  private readonly proposals = new Map<string, Proposal>()

  constructor(deps: RescheduleDeps) {
    this.db = deps.db
    this.todo = deps.todo
    this.clock = deps.clock ?? (() => new Date())
    this.log = deps.log
    this.ttl = deps.ttlMs ?? 60 * 60 * 1000
  }

  private now(): Now {
    return toNow(this.clock())
  }

  // —— 对外 ——

  /** 生成方案，不写库。改动本身不合法（活动已经结束、调课对不上……）直接抛错，message 是给人看的 */
  propose(change: Change, opts: { origin?: ProposalOrigin } = {}): Proposal {
    const origin: ProposalOrigin = opts.origin === 'chat' ? 'chat' : 'manual'
    const body = this.compute(change, origin, this.now())
    const p = this.store(change, origin, body)
    this.log?.info('reschedule', '生成了方案', {
      id: p.id,
      kind: change.kind,
      origin,
      moves: p.moves.length,
      removed: p.removed.length,
      added: p.added.length,
      needsConfirm: p.needsConfirm,
    })
    return p
  }

  get(id: string): Proposal | undefined {
    this.expire()
    return this.proposals.get(id)
  }

  /** 确认调整 */
  confirm(id: string): ConfirmResult {
    const p = this.get(id)
    if (!p) return { ok: false, reason: 'expired' }
    this.proposals.delete(id)
    const now = this.now()
    const fresh = this.compute(p.change, p.origin, now)
    if (!sameOutcome(p, fresh)) {
      const np = this.store(p.change, p.origin, fresh)
      this.log?.info('reschedule', '方案过时了，重新生成', { id, next: np.id, kind: p.kind })
      return { ok: false, reason: 'stale', proposal: np }
    }
    const applied = this.todo.commit(`reschedule_${p.kind}`, () => this.apply(p.change, now, p.origin).applied)
    this.log?.info('reschedule', '确认了方案', { id, kind: p.kind, moves: fresh.moves.length, ...applied })
    return { ok: true, proposal: { ...p, ...fresh }, applied }
  }

  /** 暂不调整：改动照写，要挪的段钉在原地 */
  keep(id: string): KeepResult {
    const p = this.get(id)
    if (!p) return { ok: false, reason: 'expired' }
    this.proposals.delete(id)
    if (p.kind === 'reduce_daily' || p.kind === 'resolve') {
      this.log?.info('reschedule', '暂不调整（什么都不写）', { id, kind: p.kind })
      return { ok: true, proposal: p, applied: {}, pinned: [] }
    }
    const now = this.now()
    const fresh = this.compute(p.change, p.origin, now)
    const pins = blocksToPin(fresh)
    const applied = this.todo.commit(`reschedule_keep_${p.kind}`, () => {
      const a = this.apply(p.change, now, p.origin).applied
      setPinned(this.db, pins, true)
      return a
    })
    this.log?.info('reschedule', '暂不调整，原安排钉住', { id, kind: p.kind, pinned: pins.length, ...applied })
    return { ok: true, proposal: { ...p, ...fresh }, applied, pinned: pins }
  }

  /** 放弃：什么都不写；返回这个方案原来在不在 */
  discard(id: string): boolean {
    const had = this.proposals.delete(id)
    if (had) this.log?.info('reschedule', '放弃了方案', { id })
    return had
  }

  // —— 内部 ——

  private store(change: Change, origin: ProposalOrigin, body: ProposalBody): Proposal {
    this.expire()
    const p: Proposal = { ...body, id: randomUUID(), createdAt: this.clock().getTime(), change, origin }
    this.proposals.set(p.id, p)
    while (this.proposals.size > MAX_KEEP) this.proposals.delete(this.proposals.keys().next().value!)
    return p
  }

  private expire() {
    const t = this.clock().getTime()
    for (const [id, p] of this.proposals) if (t - p.createdAt > this.ttl) this.proposals.delete(id)
  }

  /** 试算：保存点里写改动、重排、比对，最后回滚 */
  private compute(change: Change, origin: ProposalOrigin, now: Now): ProposalBody {
    return this.db.peek(() => {
      const before = buildPlanInput(this.db, now)
      const baseline = planSchedule(before)
      const effect = this.apply(change, now, origin, { before, baseline })
      const after = buildPlanInput(this.db, now)
      const result = planSchedule(after)
      return diffProposal({
        kind: change.kind,
        now,
        cause: effect.cause,
        warnings: effect.warnings,
        tasks: listTasks(this.db),
        before,
        after,
        baseline,
        result,
        focus: effect.focus,
        reduce: effect.reduce,
      })
    })
  }

  /**
   * 把改动写进库（在 peek 里是试算，在 commit 里是真写）。先检查，不合法抛错。
   * ctx：试算时带着改动前的输入和排程，写说明用。
   */
  private apply(change: Change, now: Now, origin: ProposalOrigin, ctx?: { before: PlanInput; baseline: PlanResult }): Effect {
    if (!change || typeof change !== 'object') throw new ScheduleInputError('改动是空的')
    const label = CAUSE_LABELS[change.kind]
    const ts = this.clock().getTime()
    switch (change.kind) {
      case 'add_event': {
        const x = change.event
        const errors = validateEventInput(x)
        if (errors.length) throw new ScheduleInputError(errors.join('；'))
        if (x.date < now.date || (x.date === now.date && clockMin(x.end) <= now.minute)) throw new ScheduleInputError('这个活动已经结束了')
        const warnings = this.overlapWarnings(x.date, clockMin(x.start), clockMin(x.end))
        const ev = addEvent(this.db, x, { origin, now: ts })
        return { cause: { label, text: `${ev.title} ${slotText({ date: ev.date, startMin: clockMin(ev.start), endMin: clockMin(ev.end) }, now.date)}` }, warnings, applied: { eventId: ev.id } }
      }
      case 'remove_event': {
        const ev = getEvent(this.db, change.id)
        if (!ev) throw new ScheduleInputError('这个活动已经不在了')
        removeEvent(this.db, ev.id)
        return { cause: { label, text: `${ev.title} ${slotText({ date: ev.date, startMin: clockMin(ev.start), endMin: clockMin(ev.end) }, now.date)}` }, warnings: [], applied: {} }
      }
      case 'add_override': {
        const opts = { replace: change.replace === true }
        const plan = previewOverride(this.db, change.override, opts)
        const { override } = addOverride(this.db, change.override, { ...opts, origin, now: ts })
        const warnings = plan.clashes.map(
          ({ a, b }) => `${dayText(plan.days.find((d) => d.after.courses.includes(a))?.date ?? override.date)}：${a.name} ${a.start}–${a.end} 和 ${b.name} ${b.start}–${b.end} 时间重叠`,
        )
        return { cause: { label, text: plan.summary }, warnings, applied: { overrideId: override.id } }
      }
      case 'remove_override': {
        const old = Number.isInteger(change.id) ? getOverride(this.db, change.id) : undefined
        if (!old) throw new ScheduleInputError('这条调课已经不在了')
        const summary = listOverrides(this.db).find((o) => o.id === old.id)?.summary ?? '这条调课'
        removeOverride(this.db, old.id)
        return { cause: { label, text: summary }, warnings: [], applied: {} }
      }
      case 'reduce_daily': {
        const t = getTask(this.db, change.taskId)
        if (!t || t.kind !== 'daily' || t.status !== 'active') throw new ScheduleInputError('只有进行中的每日必做能减量')
        if (!isDateStr(change.date) || change.date < now.date) throw new ScheduleInputError('只能给今天以后减量')
        if (!onWeekday(t.weekdays, change.date)) throw new ScheduleInputError('这天本来就不用做')
        const from = listReductions(this.db).find((r) => r.taskId === t.id && r.date === change.date)?.minutes ?? t.estimateMin
        const to = change.minutes
        if (typeof to !== 'number' || !Number.isInteger(to) || to < 0 || to > MAX_MIN) throw new ScheduleInputError('减到的分钟数不对')
        if (to >= from) throw new ScheduleInputError(`减到的分钟数要比现在的 ${from} 分钟少`)
        setReduction(this.db, { taskId: t.id, date: change.date, minutes: to })
        const day = change.date === now.date ? '今天' : dayText(change.date)
        const miss = ctx?.baseline.unplaced.find((u) => u.taskId === t.id && u.date === change.date)?.minutes ?? 0
        const text = miss > 0 ? `${day}的空闲排不下「${t.title}」的 ${from} 分钟（差 ${miss} 分钟）` : `「${t.title}」${day}少做一点`
        return { cause: { label, text }, warnings: [], applied: {}, reduce: { taskId: t.id, title: t.title, date: change.date, from, to } }
      }
      case 'resolve': {
        const ids = Array.isArray(change.blockIds) ? [...new Set(change.blockIds)] : []
        if (!ids.length || !ids.every((id) => Number.isInteger(id))) throw new ScheduleInputError('要重新安排哪一段？')
        for (const id of ids) {
          const b = this.db.get<{ status: string; pinned: number }>('SELECT status, pinned FROM schedule_block WHERE id = ?', id)
          if (!b) throw new ScheduleInputError('这一段已经不在了（可能刚重排过），刷新一下再试')
          if (b.status !== 'planned' || b.pinned !== 1) throw new ScheduleInputError('这一段不用重新安排')
        }
        const conflicts = ctx ? findConflicts(ctx.before).filter((c) => ids.includes(c.blockId)) : []
        setPinned(this.db, ids, false)
        const text = conflicts.length
          ? conflicts.map((c) => `${spanText([c.startMin, c.endMin])} 和「${c.with}」冲突`).join('；')
          : '之前选了「暂不调整」留在原处的段'
        return { cause: { label, text }, warnings: [], applied: {}, focus: ids }
      }
      default:
        throw new ScheduleInputError('不认识的改动')
    }
  }

  /** 活动和这天的课、作息、别的活动时间重叠：只提醒，不拦 */
  private overlapWarnings(date: DateStr, s: number, e: number): string[] {
    const day = {
      date,
      courses: getDay(this.db, date).courses.map((c) => ({ startMin: c.startMin, endMin: c.endMin, name: c.name })),
      extra: this.db
        .all<{ title: string; start_time: string; end_time: string }>('SELECT title, start_time, end_time FROM event WHERE date = ? ORDER BY start_time, id', date)
        .map((x) => ({ startMin: clockMin(x.start_time), endMin: clockMin(x.end_time), name: x.title })),
    }
    return dayBusy(day, listRoutine(this.db), getScheduleConfig(this.db))
      .filter((p) => p.kind !== 'buffer' && p.startMin < e && p.endMin > s)
      .map((p) => `和「${p.label} ${spanText([p.startMin, p.endMin])}」时间重叠`)
  }
}
