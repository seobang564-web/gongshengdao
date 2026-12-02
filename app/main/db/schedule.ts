/**
 * 排程的数据库层（4 号分支，T-P1-01）：任务、作息固定项、排程设置、排程块、每日必做减量，以及重排 replan。
 * 表结构在 migrations/004_scheduler.sql；算法在 app/shared/schedule/（纯函数）。
 *
 * 给后面的分支用：
 *   - 5 号待办：saveTask 存任务，存完或勾选以后调 replan(db, toNow(new Date()))；今天的待办 = listBlocks(db, { from: 今天, to: 今天 })。
 *     勾选一段：块改成 done、任务 remaining_min 扣掉这段（5 号做）；replan 不会再动 done 的块。
 *   - 6 号重排确认：临时活动存表 event（addEvent / removeEvent），buildPlanInput 把它放进每天的 extra。
 *     出方案不写库：app/main/reschedule.ts 在 db.peek 里写改动 + planSchedule，再回滚。
 *     「暂不调整」把块钉住（setPinned），以后 replan 不动它。每日必做减量：用户同意后 setReduction。
 *   - 7 号提醒：replan 返回的 risks（shortfall > 0 的作业）就是要发 deadline_risk 的。
 *   - 14 号聊天：「明天怎么安排」直接 listBlocks 明天的。
 *
 * 这个文件不引用 electron，测试里直接用内存库测。
 */
import {
  ALL_WEEKDAYS,
  DEFAULT_SCHEDULE_CONFIG,
  planHorizon,
  planSchedule,
  validateRoutineInput,
  validateScheduleConfig,
  validateTaskInput,
  type Block,
  type BlockStatus,
  type DailyReduction,
  type EventInput,
  type EventOrigin,
  type Now,
  type PlanInput,
  type PlanResult,
  type Preferred,
  type RoutineInput,
  type RoutineItem,
  type ScheduleConfig,
  type Task,
  type TaskInput,
  type TaskKind,
  type TaskStatus,
  type TempEvent,
  eventBusy,
  validateEventInput,
} from '@shared/schedule'
import { isDateStr, todayOf, type DateStr } from '@shared/timetable'
import type { Db } from './db'
import { getSetting, setSetting } from './settings'
import { getDay } from './timetable'

/** 作息窗口和缓冲存在 settings 表里的名字 */
export const SCHEDULE_CONFIG_KEY = 'schedule.config'

/** 录入不合法：message 是给人看的 */
export class ScheduleInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScheduleInputError'
  }
}

/** 本地时刻 → 排程用的「当地日期 + 当天第几分钟」 */
export function toNow(d: Date): Now {
  return { date: todayOf(d), minute: d.getHours() * 60 + d.getMinutes() }
}

// —— 排程设置 ——

export function getScheduleConfig(db: Db): ScheduleConfig {
  const saved = getSetting<Partial<ScheduleConfig>>(db, SCHEDULE_CONFIG_KEY)
  const merged = { ...DEFAULT_SCHEDULE_CONFIG, ...(saved ?? {}) }
  return validateScheduleConfig(merged).length === 0 ? merged : { ...DEFAULT_SCHEDULE_CONFIG }
}

/** 改排程设置（可以只给要改的几项） */
export function setScheduleConfig(db: Db, patch: Partial<ScheduleConfig>, now = Date.now()): ScheduleConfig {
  const next = { ...getScheduleConfig(db), ...patch }
  const errors = validateScheduleConfig(next)
  if (errors.length) throw new ScheduleInputError(errors.join('；'))
  setSetting(db, SCHEDULE_CONFIG_KEY, next, now)
  return next
}

// —— 作息固定项 ——

interface RoutineRow {
  id: number
  name: string
  start_time: string
  end_time: string
  weekdays: number
  buffer_after: number | null
}

const toRoutine = (r: RoutineRow): RoutineItem => ({
  id: r.id,
  name: r.name,
  start: r.start_time,
  end: r.end_time,
  weekdays: r.weekdays,
  bufferAfter: r.buffer_after,
})

/** 全部作息项，按开始时间排 */
export function listRoutine(db: Db): RoutineItem[] {
  return db.all<RoutineRow>('SELECT * FROM routine ORDER BY start_time, id').map(toRoutine)
}

export function saveRoutine(db: Db, input: RoutineInput): RoutineItem {
  const errors = validateRoutineInput(input)
  if (errors.length) throw new ScheduleInputError(errors.join('；'))
  const values = [input.name.trim(), input.start, input.end, input.weekdays ?? ALL_WEEKDAYS, input.bufferAfter ?? null] as const
  let id: number
  if (input.id !== undefined) {
    const r = db.run('UPDATE routine SET name = ?, start_time = ?, end_time = ?, weekdays = ?, buffer_after = ? WHERE id = ?', ...values, input.id)
    if (r.changes === 0) throw new ScheduleInputError('这个作息项已经不在了')
    id = input.id
  } else {
    id = db.run('INSERT INTO routine (name, start_time, end_time, weekdays, buffer_after) VALUES (?, ?, ?, ?, ?)', ...values).lastInsertRowid
  }
  return toRoutine(db.get<RoutineRow>('SELECT * FROM routine WHERE id = ?', id)!)
}

export function deleteRoutine(db: Db, id: number): boolean {
  return db.run('DELETE FROM routine WHERE id = ?', id).changes > 0
}

// —— 任务 ——

interface TaskRow {
  id: number
  title: string
  kind: TaskKind
  deadline_date: string | null
  deadline_time: string | null
  estimate_min: number
  remaining_min: number
  splittable: number
  min_seg: number
  max_seg: number
  preferred: Preferred | null
  weekdays: number
  status: TaskStatus
}

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  kind: r.kind,
  deadline: r.deadline_date && r.deadline_time ? { date: r.deadline_date, time: r.deadline_time } : null,
  estimateMin: r.estimate_min,
  remainingMin: r.remaining_min,
  splittable: r.splittable === 1,
  minSeg: r.min_seg,
  maxSeg: r.max_seg,
  preferred: r.preferred,
  weekdays: r.weekdays,
  status: r.status,
})

export function listTasks(db: Db, opts: { status?: TaskStatus } = {}): Task[] {
  const rows = opts.status
    ? db.all<TaskRow>('SELECT * FROM task WHERE status = ? ORDER BY id', opts.status)
    : db.all<TaskRow>('SELECT * FROM task ORDER BY id')
  return rows.map(toTask)
}

export function getTask(db: Db, id: number): Task | undefined {
  const r = db.get<TaskRow>('SELECT * FROM task WHERE id = ?', id)
  return r && toTask(r)
}

/** 新建或修改任务（不重排；调用方存完再 replan） */
export function saveTask(db: Db, input: TaskInput, now = Date.now()): Task {
  const errors = validateTaskInput(input)
  if (errors.length) throw new ScheduleInputError(errors.join('；'))
  const old = input.id !== undefined ? getTask(db, input.id) : undefined
  if (input.id !== undefined && !old) throw new ScheduleInputError('这个任务已经不在了')
  const cfg = getScheduleConfig(db)
  const minSeg = input.minSeg ?? old?.minSeg ?? cfg.defaultMinSeg
  const maxSeg = Math.max(minSeg, input.maxSeg ?? old?.maxSeg ?? cfg.defaultMaxSeg)
  const deadline = input.kind === 'homework' ? input.deadline! : null
  const values = [
    input.title.trim(),
    input.kind,
    deadline?.date ?? null,
    deadline?.time ?? null,
    input.estimateMin,
    input.remainingMin ?? old?.remainingMin ?? input.estimateMin,
    (input.splittable ?? old?.splittable ?? input.kind !== 'daily') ? 1 : 0,
    minSeg,
    maxSeg,
    input.kind === 'daily' ? (input.preferred ?? null) : null,
    input.kind === 'daily' ? (input.weekdays ?? old?.weekdays ?? ALL_WEEKDAYS) : ALL_WEEKDAYS,
    input.status ?? old?.status ?? 'active',
  ] as const
  let id: number
  if (old) {
    db.run(
      `UPDATE task SET title = ?, kind = ?, deadline_date = ?, deadline_time = ?, estimate_min = ?, remaining_min = ?,
         splittable = ?, min_seg = ?, max_seg = ?, preferred = ?, weekdays = ?, status = ?, updated_at = ? WHERE id = ?`,
      ...values,
      now,
      old.id,
    )
    id = old.id
  } else {
    id = db.run(
      `INSERT INTO task (title, kind, deadline_date, deadline_time, estimate_min, remaining_min,
         splittable, min_seg, max_seg, preferred, weekdays, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...values,
      now,
      now,
    ).lastInsertRowid
  }
  return getTask(db, id)!
}

/** 删任务（它的块、减量跟着删） */
export function deleteTask(db: Db, id: number): boolean {
  return db.run('DELETE FROM task WHERE id = ?', id).changes > 0
}

// —— 排程块 ——

interface BlockRow {
  id: number
  task_id: number
  date: string
  start_min: number
  end_min: number
  status: BlockStatus
  pinned: number
}

const toBlock = (r: BlockRow): Block => ({
  id: r.id,
  taskId: r.task_id,
  date: r.date,
  startMin: r.start_min,
  endMin: r.end_min,
  status: r.status,
  pinned: r.pinned === 1,
})

/** 钉住 / 解开一批块（6 号「暂不调整」/「重新安排」）；返回改了几条 */
export function setPinned(db: Db, ids: readonly number[], pinned: boolean): number {
  let n = 0
  for (const id of ids) n += db.run('UPDATE schedule_block SET pinned = ? WHERE id = ?', pinned ? 1 : 0, id).changes
  return n
}

// —— 临时活动（6 号分支）——

interface EventRow {
  id: number
  title: string
  date: string
  start_time: string
  end_time: string
  origin: EventOrigin
  created_at: number
}

const toEvent = (r: EventRow): TempEvent => ({
  id: r.id,
  title: r.title,
  date: r.date,
  start: r.start_time,
  end: r.end_time,
  origin: r.origin,
  createdAt: r.created_at,
})

/** 临时活动，按日期、开始时间排；可以按日期范围过滤 */
export function listEvents(db: Db, range: { from?: DateStr; to?: DateStr } = {}): TempEvent[] {
  const rows = db.all<EventRow>(
    'SELECT * FROM event WHERE date >= ? AND date <= ? ORDER BY date, start_time, id',
    range.from ?? '0000-00-00',
    range.to ?? '9999-99-99',
  )
  return rows.map(toEvent)
}

export function getEvent(db: Db, id: number): TempEvent | undefined {
  const r = db.get<EventRow>('SELECT * FROM event WHERE id = ?', id)
  return r && toEvent(r)
}

/** 加一条临时活动（只写库，不重排；6 号的重排确认服务负责重排） */
export function addEvent(db: Db, input: EventInput, opts: { origin?: EventOrigin; now?: number } = {}): TempEvent {
  const errors = validateEventInput(input)
  if (errors.length) throw new ScheduleInputError(errors.join('；'))
  const id = db.run(
    'INSERT INTO event (title, date, start_time, end_time, origin, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    input.title.trim(),
    input.date,
    input.start,
    input.end,
    opts.origin ?? 'manual',
    opts.now ?? Date.now(),
  ).lastInsertRowid
  return getEvent(db, id)!
}

/** 删一条临时活动；返回被删的那条，已经不在了是 null */
export function removeEvent(db: Db, id: number): TempEvent | null {
  const old = getEvent(db, id)
  if (!old) return null
  db.run('DELETE FROM event WHERE id = ?', id)
  return old
}

/** 排程块，按日期、开始时间排；可以按日期范围、任务过滤 */
export function listBlocks(db: Db, opts: { from?: DateStr; to?: DateStr; taskId?: number } = {}): Block[] {
  const conds: [string, string | number | undefined][] = [
    ['date >= ?', opts.from],
    ['date <= ?', opts.to],
    ['task_id = ?', opts.taskId],
  ]
  const used = conds.filter(([, v]) => v !== undefined)
  const where = used.map(([c]) => c)
  const params = used.map(([, v]) => v as string | number)
  const sql = `SELECT * FROM schedule_block ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date, start_min, task_id, id`
  return db.all<BlockRow>(sql, ...params).map(toBlock)
}

// —— 每日必做减量 ——

export function listReductions(db: Db): DailyReduction[] {
  return db
    .all<{ task_id: number; date: string; minutes: number }>('SELECT * FROM daily_reduction ORDER BY task_id, date')
    .map((r) => ({ taskId: r.task_id, date: r.date, minutes: r.minutes }))
}

/** 用户同意减量以后写（6 号分支调）；下次 replan 按它排 */
export function setReduction(db: Db, r: DailyReduction): void {
  const t = getTask(db, r.taskId)
  if (!t || t.kind !== 'daily') throw new ScheduleInputError('只有每日必做能减量')
  if (!isDateStr(r.date)) throw new ScheduleInputError('日期不对')
  if (!Number.isInteger(r.minutes) || r.minutes < 0 || r.minutes > 6000) throw new ScheduleInputError('减到的分钟数不对')
  db.run(
    `INSERT INTO daily_reduction (task_id, date, minutes) VALUES (?, ?, ?)
     ON CONFLICT (task_id, date) DO UPDATE SET minutes = excluded.minutes`,
    r.taskId,
    r.date,
    r.minutes,
  )
}

// —— 重排 ——

/** 从库里拼出排程输入：课程按 planHorizon 要的每一天走 getDay（已叠加调课），临时活动放进 extra */
export function buildPlanInput(db: Db, now: Now): PlanInput {
  if (!isDateStr(now.date) || !Number.isInteger(now.minute) || now.minute < 0 || now.minute >= 1440) {
    throw new ScheduleInputError('当前时刻不对')
  }
  const config = getScheduleConfig(db)
  const tasks = listTasks(db, { status: 'active' })
  const horizon = planHorizon(now, tasks, config)
  const events = listEvents(db, { from: horizon[0], to: horizon[horizon.length - 1] })
  const days = horizon.map((date) => ({
    date,
    courses: getDay(db, date).courses.map((c) => ({ startMin: c.startMin, endMin: c.endMin, name: c.name })),
    extra: events.filter((x) => x.date === date).map(eventBusy),
  }))
  return {
    now,
    config,
    routine: listRoutine(db),
    tasks,
    blocks: listBlocks(db),
    reductions: listReductions(db),
    days,
  }
}

/**
 * 重排并写库：已勾选的、已经开始的、钉住的块不动；其余还没开始的 planned 块换成这次排出来的。
 * 只动当前时刻之后（开题 4.4）。返回排程结果，新块带上了库里的 id。
 * 这次排出来和原来一模一样的块（同任务、同一天、同起止）保留原来的 id，只删真正挪走的、插真正新的——
 * 勾掉一段以后后面没变的段 id 不变，页面上的行、7 号按块 id 记的提醒都还对得上（5 号分支）。
 */
export function replan(db: Db, now: Now, ts = Date.now()): PlanResult {
  return db.transaction(() => {
    const input = buildPlanInput(db, now)
    const result = planSchedule(input)
    const stale = db.all<BlockRow>(
      `SELECT * FROM schedule_block WHERE status = 'planned' AND pinned = 0 AND (date > ? OR (date = ? AND start_min >= ?)) ORDER BY id`,
      now.date,
      now.date,
      now.minute,
    )
    const key = (b: { taskId: number; date: string; startMin: number; endMin: number }) => `${b.taskId}|${b.date}|${b.startMin}|${b.endMin}`
    const pool = new Map<string, number[]>()
    for (const r of stale) {
      const k = key(toBlock(r))
      pool.set(k, [...(pool.get(k) ?? []), r.id])
    }
    const fresh = result.blocks.filter((b) => !b.kept)
    for (const b of fresh) {
      const same = pool.get(key(b))
      if (same?.length) b.id = same.shift()!
    }
    for (const ids of pool.values()) for (const id of ids) db.run('DELETE FROM schedule_block WHERE id = ?', id)
    for (const b of fresh) {
      if (b.id !== null) continue
      b.id = db.run(
        'INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        b.taskId,
        b.date,
        b.startMin,
        b.endMin,
        'planned',
        ts,
      ).lastInsertRowid
    }
    return result
  })
}
