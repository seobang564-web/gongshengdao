/**
 * 今日待办（5 号分支，T-P1-06）：录入、修改、删除、勾选任务，以及作息设置——每个改动都是
 * 「一个事务里改库 + 重排（4 号的 replan）」，事务提交后再发事件。只动当前时刻之后，已勾选、已开始的段不变（开题 4.4）。
 *
 *   勾选一段     块改 done；作业 / 可调整活动的剩余耗时扣掉这段；发 task_done（桌面人物欢呼、木屋 B6）。
 *               剩余扣到 0 → 返回 askFinished，页面问「整个写完了吗」（开题 4.7）。
 *   撤销勾选     块回 planned，剩余加回来，不发事件。
 *   没做         等待反馈的段：删掉，分钟回到排程队列（系统不推断用户做完了，也不自动顺延）。
 *   写完了吗     写完了 → 任务 done；还有剩余 N 分钟 → 剩余 = N，回到排程队列。
 *   同意减量     每日必做的减量建议，用户点了才写 daily_reduction（页面上走 6 号的重排确认卡片）。
 *   commit       改库 + 重排，6 号的重排确认服务（reschedule.ts）用它写「确认调整」「暂不调整」。
 *
 * 排程结果里的放不下、减量建议、截止风险不进库，留在内存里（每次重排更新）；启动时、跨天时各重排一次。
 * 这个文件不引用 electron：测试里用内存库、假时钟直接测（tests/todo-*.test.ts）。
 * 日志只记动作和 id，不记任务名。
 */
import {
  DEFAULT_SCHEDULE_CONFIG,
  findConflicts,
  type DailyReduction,
  type Now,
  type PlanResult,
  type RoutineInput,
  type RoutineItem,
  type ScheduleConfig,
  type Task,
  type TaskInput,
} from '@shared/schedule'
import type { AppEvent, TaskDoneSource } from '@shared/events'
import { isDateStr, todayOf } from '@shared/timetable'
import {
  awaitingConfirm,
  buildTodayView,
  summarizeTasks,
  type CheckResult,
  type FinishAnswer,
  type ScheduleSettings,
  type TaskSummary,
  type TodayView,
} from '@shared/todo'
import type { Db } from './db'
import {
  ScheduleInputError,
  buildPlanInput,
  deleteRoutine,
  deleteTask,
  getScheduleConfig,
  getTask,
  listBlocks,
  listEvents,
  listReductions,
  listRoutine,
  listTasks,
  replan,
  saveRoutine,
  saveTask,
  setReduction,
  setScheduleConfig,
  toNow,
} from './db/schedule'

/** 操作不成立（这一段已经不在了、任务已经完成……）：message 是给人看的 */
export class TodoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TodoError'
  }
}

interface MiniLog {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
  error?(tag: string, msg: string, fields?: Record<string, unknown>): void
}

export interface TodoDeps {
  db: Db
  /** 发事件（主进程里是 EventBus.emit） */
  emit?: (event: AppEvent) => void
  /** 现在几点；测试里换成假的 */
  clock?: () => Date
  log?: MiniLog
  /**
   * 重排写进库以后（事务提交后）调一次，reason 同日志里的。主进程用它通知所有窗口重读待办——
   * 桌面窗口（12 号）没有焦点，不通知的话主窗口里加的任务要等它下一次定时重读才出现（12-09 Windows 实测）。
   */
  onChange?: (reason: string) => void
}

interface BlockRow {
  id: number
  task_id: number
  date: string
  start_min: number
  end_min: number
  status: 'planned' | 'done'
}

const MAX_MIN = 6000

export class TodoService {
  private readonly db: Db
  private readonly emit: (event: AppEvent) => void
  private readonly clock: () => Date
  private readonly log: MiniLog | undefined
  private readonly onChange: (reason: string) => void
  private last: PlanResult | null = null
  private lastDate: string | null = null

  constructor(deps: TodoDeps) {
    this.db = deps.db
    this.emit = deps.emit ?? (() => {})
    this.clock = deps.clock ?? (() => new Date())
    this.log = deps.log
    this.onChange = deps.onChange ?? (() => {})
  }

  private now(): Now {
    return toNow(this.clock())
  }

  /** 重排并写库（只动当前时刻之后），记下结果；写完通知 onChange */
  replan(reason = 'manual'): PlanResult {
    const result = this.plan(reason)
    this.changed(reason)
    return result
  }

  private plan(reason: string): PlanResult {
    const now = this.now()
    const result = replan(this.db, now)
    this.last = result
    this.lastDate = now.date
    this.log?.info('todo', '重排了', {
      reason,
      blocks: result.blocks.length,
      unplaced: result.unplaced.length,
      risks: result.risks.length,
      suggestions: result.suggestions.length,
    })
    return result
  }

  /** 最近一次排程结果；还没排过就排一次 */
  lastPlan(): PlanResult {
    return this.last ?? this.replan('first')
  }

  /** 跨天了就重排（主进程每分钟调一次）；返回这次有没有重排 */
  tick(): boolean {
    if (this.lastDate !== null && todayOf(this.clock()) === this.lastDate) return false
    this.replan(this.lastDate === null ? 'first' : 'new_day')
    return true
  }

  /**
   * 改库 + 重排（一个事务），给 6 号的重排确认服务（app/main/reschedule.ts）写库用。
   * 别的分支要改任务请用这里现成的方法，别直接 saveTask 再自己 replan。
   */
  commit<T>(reason: string, fn: () => T): T {
    return this.mutate(reason, fn)
  }

  /** 改库 + 重排放在一个事务里：重排失败，改动一起回滚；提交后才通知 */
  private mutate<T>(reason: string, fn: () => T): T {
    const r = this.db.transaction(() => {
      const r = fn()
      this.plan(reason)
      return r
    })
    this.changed(reason)
    return r
  }

  /** 通知出错不影响改库的结果 */
  private changed(reason: string): void {
    try {
      this.onChange(reason)
    } catch (e) {
      this.log?.error?.('todo', '通知改动时出错', { err: e instanceof Error ? e : new Error(String(e)) })
    }
  }

  // —— 读 ——

  today(): TodayView {
    this.tick()
    const now = this.now()
    return buildTodayView({
      date: now.date,
      tasks: listTasks(this.db),
      blocks: listBlocks(this.db),
      reductions: listReductions(this.db),
      plan: this.lastPlan(),
      events: listEvents(this.db, { from: now.date, to: now.date }),
      // 和课程、作息、临时活动重叠的段（「暂不调整」钉住的、已经开始的）：待办卡标红（6 号分支）
      conflicts: findConflicts(buildPlanInput(this.db, now)),
    })
  }

  tasks(): TaskSummary[] {
    this.tick()
    return summarizeTasks(listTasks(this.db), listBlocks(this.db), this.now(), this.lastPlan().risks)
  }

  // —— 任务 ——

  saveTask(input: TaskInput): Task {
    const old = input.id !== undefined ? getTask(this.db, input.id) : undefined
    // 新建的作业、改了截止的作业：截止要晚于现在（改别的字段时不拦已经过了截止的作业）
    if (input?.kind === 'homework' && input.deadline && isDateStr(input.deadline.date)) {
      const changed = !old || old.deadline?.date !== input.deadline.date || old.deadline?.time !== input.deadline.time
      const now = this.now()
      const at = `${input.deadline.date} ${input.deadline.time}`
      const nowText = `${now.date} ${String(Math.floor(now.minute / 60)).padStart(2, '0')}:${String(now.minute % 60).padStart(2, '0')}`
      if (changed && at <= nowText) throw new ScheduleInputError('截止时间已经过了')
    }
    const task = this.mutate(input.id === undefined ? 'task_add' : 'task_edit', () => saveTask(this.db, input, this.clock().getTime()))
    this.log?.info('todo', input.id === undefined ? '新建了任务' : '改了任务', { id: task.id, kind: task.kind })
    return task
  }

  deleteTask(id: number): void {
    const removed = this.mutate('task_delete', () => deleteTask(this.db, id))
    this.log?.info('todo', removed ? '删了任务' : '要删的任务已经不在了', { id })
  }

  // —— 勾选 ——

  private block(id: number): BlockRow {
    const b = this.db.get<BlockRow>('SELECT * FROM schedule_block WHERE id = ?', id)
    if (!b) throw new TodoError('这一段已经不在了（可能刚重排过），刷新一下再试')
    return b
  }

  private activeTask(id: number): Task {
    const t = getTask(this.db, id)
    if (!t) throw new TodoError('这个任务已经不在了')
    if (t.status !== 'active') throw new TodoError('这个任务已经完成了')
    return t
  }

  private setRemaining(t: Task, minutes: number, status: Task['status'] = t.status) {
    this.db.run(
      'UPDATE task SET remaining_min = ?, status = ?, updated_at = ? WHERE id = ?',
      Math.max(0, Math.min(MAX_MIN, minutes)),
      status,
      this.clock().getTime(),
      t.id,
    )
  }

  /** 勾掉一段：扣剩余耗时、重排、发 task_done；剩余扣到 0 时 askFinished。source：在哪勾的（聊天里说做完了是 chat，10 号） */
  check(blockId: number, opts: { source?: TaskDoneSource } = {}): CheckResult {
    const b = this.block(blockId)
    if (b.status === 'done') {
      // 已经勾过（比如两个窗口同时点）：不重复扣、不重复发事件
      const t = getTask(this.db, b.task_id)!
      return { task: t, askFinished: awaitingConfirm(t) }
    }
    const t = this.activeTask(b.task_id)
    this.mutate('check', () => {
      this.db.run("UPDATE schedule_block SET status = 'done' WHERE id = ?", blockId)
      // 每日必做按天算，不用剩余耗时
      if (t.kind !== 'daily') this.setRemaining(t, t.remainingMin - (b.end_min - b.start_min))
    })
    const task = getTask(this.db, t.id)!
    this.log?.info('todo', '勾了一段', { block: blockId, task: t.id })
    this.emit({ type: 'task_done', taskId: task.id, title: task.title, source: opts.source ?? 'card', at: this.clock().getTime() })
    return { task, askFinished: awaitingConfirm(task) }
  }

  /** 撤销勾选：剩余加回来，任务回到进行中；不发事件 */
  uncheck(blockId: number): void {
    const b = this.block(blockId)
    if (b.status !== 'done') return
    const t = getTask(this.db, b.task_id)
    if (!t) throw new TodoError('这个任务已经不在了')
    this.mutate('uncheck', () => {
      this.db.run("UPDATE schedule_block SET status = 'planned' WHERE id = ?", blockId)
      const back = t.kind === 'daily' ? t.remainingMin : t.remainingMin + (b.end_min - b.start_min)
      this.setRemaining(t, back, 'active')
    })
    this.log?.info('todo', '撤销了勾选', { block: blockId, task: t.id })
  }

  /** 等待反馈的一段，用户说没做：删掉，分钟回到排程队列 */
  skip(blockId: number): void {
    const b = this.block(blockId)
    if (b.status === 'done') throw new TodoError('这一段已经勾掉了，要改先撤销勾选')
    this.activeTask(b.task_id)
    this.mutate('skip', () => this.db.run('DELETE FROM schedule_block WHERE id = ?', blockId))
    this.log?.info('todo', '一段没做，回到排程队列', { block: blockId, task: b.task_id })
  }

  /**
   * 回答「整个写完了吗」（开题 4.7），任务列表里的「标记完成」也走这里。
   *   写完了：任务 done，还没勾的段删掉。剩余还没扣到 0 就说写完了（提前做完）也算完成一项，发 task_done；
   *           扣到 0 的那次勾选已经发过了，不重复发。
   *   还有剩余：剩余 = moreMin，回到排程队列。
   */
  finish(taskId: number, answer: FinishAnswer, opts: { source?: TaskDoneSource } = {}): Task {
    const t = this.activeTask(taskId)
    if (t.kind === 'daily') throw new TodoError('每日必做按天算，不用标记完成')
    if (answer.done) {
      const early = t.remainingMin > 0
      this.mutate('finish', () => {
        this.setRemaining(t, 0, 'done')
        this.db.run("DELETE FROM schedule_block WHERE task_id = ? AND status = 'planned'", t.id)
      })
      this.log?.info('todo', '任务写完了', { task: t.id, early })
      const task = getTask(this.db, t.id)!
      if (early) this.emit({ type: 'task_done', taskId: task.id, title: task.title, source: opts.source ?? 'card', at: this.clock().getTime() })
      return task
    }
    const more = (answer as { moreMin: unknown }).moreMin
    if (typeof more !== 'number' || !Number.isInteger(more) || more < 1 || more > MAX_MIN) {
      throw new ScheduleInputError(`还要多久要是 1–${MAX_MIN} 之间的整数分钟`)
    }
    this.mutate('more', () => this.setRemaining(t, more, 'active'))
    this.log?.info('todo', '还有剩余，回到排程队列', { task: t.id, minutes: more })
    return getTask(this.db, t.id)!
  }

  /**
   * 撤销「写完了 / 还剩 N 分钟」（10 号聊天卡片的一键撤销）：任务回到进行中、剩余恢复成原来的，重排（删掉的段会重新排出来）。
   * 不发事件。
   */
  restoreProgress(taskId: number, remainingMin: number): Task {
    const t = getTask(this.db, taskId)
    if (!t) throw new TodoError('这个任务已经不在了')
    if (!Number.isInteger(remainingMin) || remainingMin < 0 || remainingMin > MAX_MIN) throw new ScheduleInputError('剩余耗时不对')
    this.mutate('restore', () => this.setRemaining(t, remainingMin, 'active'))
    this.log?.info('todo', '恢复了任务进度', { task: t.id })
    return getTask(this.db, t.id)!
  }

  /** 这个任务有没有勾过的段（撤销新建任务前看一眼） */
  hasDoneBlocks(taskId: number): boolean {
    return !!this.db.get("SELECT 1 AS x FROM schedule_block WHERE task_id = ? AND status = 'done' LIMIT 1", taskId)
  }

  /**
   * 直接写一条每日必做减量（不经确认卡片）。页面上的「同意减量」走 6 号的重排确认（reduce_daily 方案），
   * 这个方法留给测试和以后不需要卡片的地方。
   */
  acceptReduction(r: DailyReduction): void {
    if (!r || !isDateStr(r.date) || r.date < this.now().date) throw new ScheduleInputError('只能给今天以后减量')
    this.activeTask(r.taskId)
    this.mutate('reduce', () => setReduction(this.db, r))
    this.log?.info('todo', '同意了减量', { task: r.taskId, minutes: r.minutes })
  }

  // —— 作息设置 ——

  scheduleSettings(): ScheduleSettings {
    return { config: getScheduleConfig(this.db), defaults: { ...DEFAULT_SCHEDULE_CONFIG }, routine: listRoutine(this.db) }
  }

  setConfig(patch: Partial<ScheduleConfig>): ScheduleConfig {
    const cfg = this.mutate('config', () => setScheduleConfig(this.db, patch, this.clock().getTime()))
    this.log?.info('todo', '作息设置已保存', { fields: Object.keys(patch ?? {}) })
    return cfg
  }

  saveRoutine(input: RoutineInput): RoutineItem {
    const r = this.mutate('routine', () => saveRoutine(this.db, input))
    this.log?.info('todo', input.id === undefined ? '加了作息项' : '改了作息项', { id: r.id })
    return r
  }

  deleteRoutine(id: number): void {
    const removed = this.mutate('routine', () => deleteRoutine(this.db, id))
    this.log?.info('todo', removed ? '删了作息项' : '要删的作息项已经不在了', { id })
  }
}
