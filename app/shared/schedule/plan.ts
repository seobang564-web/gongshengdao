/**
 * 三轮排程（开题报告 4.4，按功能分支.md 第 1 节改成截止优先；SPEC-SC-2/3/4）。
 *
 * planSchedule 是纯函数：同样的输入一定得到同样的输出（SPEC-0-2）。没有 Date、没有随机数，
 * 所有排序都用 id 兜底，输入里任务、作息、块的先后顺序不影响结果。
 *
 * 流程
 *   1. 哪些块不动：已勾选的（不论时间）、已经开始的（开始 < 现在）、钉住的（pinned，6 号「暂不调整」）。
 *      其余还没开始的 planned 块全部重算。
 *   2. 排程范围：今天 → 最晚的作业截止日，最多 horizonDays 天（planHorizon）。
 *   3. 每天的空闲段 = 作息窗口 − 课程 − 作息固定项 − 缓冲 − 保留的块；今天从当前时刻（向上取整到 5 分钟）起。
 *   4. 逐天三轮，前一轮放好的后一轮不挤：
 *        ① 课程作业，按（截止时刻, id）从早到晚，块必须在截止前结束；先算当天分配量（dayQuota）
 *        ② 每日必做，按 id；整段放，先在偏好时段里找；放不下给减量建议（不生效）
 *        ③ 可调整活动，按 id，只排今天，能放多少放多少
 *   5. 截止风险（risk.ts）。
 *
 * 切段规则（可分段任务，segLen）
 *   段长在 [单段最短, 单段最长] 之间；例外是这一段就是整个任务剩下的全部（比如只剩 20 分钟）。
 *   切完剩下的部分必须还能按规则切开（还要 70、最长 60 → 40 + 30，不出现 60 + 10）；
 *   做不到就不在这块空闲里切，不留零头。一个任务最多有一段短于单段最短，有它就说明任务排完了。
 *   同一任务同一天的两段（包括和保留的块之间）至少隔 gapSameTask。
 *   作业和可调整活动不进短于 shortSlot 的空闲段，那些只给每日必做。
 */
import { addDays, dayNumber, type DateStr } from '../timetable'
import { ceil5, clockMin, freeSlots, onWeekday } from './free'
import { clip, intersect, subtract, total } from './interval'
import { absMin, deadlineAbs, deadlineRisks } from './risk'
import {
  PREFERRED_RANGE,
  type Block,
  type DayCourses,
  type Now,
  type PlanInput,
  type PlanResult,
  type PlannedBlock,
  type ReductionSuggestion,
  type ScheduleConfig,
  type Span,
  type Task,
  type Unplaced,
  type UnplacedReason,
} from './types'

/** 排程范围：今天 → 最晚的（还没做完的）作业截止日，最多 horizonDays 天 */
export function planHorizon(now: Now, tasks: readonly Task[], config: ScheduleConfig): DateStr[] {
  let last = now.date
  for (const t of tasks) {
    if (t.status === 'active' && t.kind === 'homework' && t.deadline && t.remainingMin > 0 && t.deadline.date > last) {
      last = t.deadline.date
    }
  }
  const n = Math.min(dayNumber(last) - dayNumber(now.date) + 1, Math.max(1, Math.floor(config.horizonDays)))
  return Array.from({ length: n }, (_, i) => addDays(now.date, i))
}

/** 这个块这次保留不动吗：已勾选、已经开始了，或者用户「暂不调整」钉住了（6 号分支） */
export function isKept(b: Block, now: Now): boolean {
  return b.status === 'done' || b.pinned === true || b.date < now.date || (b.date === now.date && b.startMin < now.minute)
}

const ceil10 = (n: number) => Math.ceil(n / 10) * 10
const floor5 = (n: number) => Math.floor(n / 5) * 5

/**
 * x 分钟能不能按 [单段最短, 单段最长] 切成若干段：存在 k 使 k × 最短 ≤ x ≤ k × 最长。0 算能。
 * 例：最短 30、最长 60 时 20、70 以外的都行吗？20 不行（不够一段），70 行（40 + 30）；
 *     最短 = 最长 = 25 时只有 25 的倍数行。
 */
export function canSplit(x: number, minSeg: number, maxSeg: number): boolean {
  if (x === 0) return true
  return Math.ceil(x / maxSeg) <= Math.floor(x / minSeg)
}

/**
 * 可分段任务在一块长 L 的空闲里切多长；切不了返回 null。
 *   quotaLeft  今天还要排多少（分配量剩下的）
 *   totalLeft  整个任务还剩多少
 * 段长不少于单段最短（除非剩下的全部都不到单段最短），所以可能比 quotaLeft 多一点。
 * 在这个前提下取最长的、并且让剩下的部分还能按规则切开（canSplit）的长度：
 *   还要 70、最长 60 → 这段切 40，剩 30；还要 80 → 切 50，剩 30。找不到就不在这块空闲里切。
 * 例外：任务本身就切不开（最短 = 最长 = 25 却还剩 155），只好照常切，最后留一个零头单独一段。
 * 所以一个任务最多只有一段短于单段最短，而且有它就说明任务排完了。
 */
export function segLen(L: number, quotaLeft: number, totalLeft: number, minSeg: number, maxSeg: number): number | null {
  const lo = Math.min(minSeg, totalLeft)
  const cap = Math.min(Math.max(quotaLeft, lo), maxSeg, L, totalLeft)
  if (cap <= 0 || cap < lo) return null
  if (!canSplit(totalLeft, minSeg, maxSeg)) return cap
  for (let len = cap; len >= lo; len--) if (canSplit(totalLeft - len, minSeg, maxSeg)) return len
  return null
}

interface DayState {
  date: DateStr
  /** 只扣课程、作息、缓冲的空闲（风险的「截止前空闲」用） */
  base: Span[]
  /** 再扣掉保留的块以后的空闲段（开排之前），判断「短空闲段」用 */
  pieces: Span[]
  /** 还没被占的空闲 */
  avail: Span[]
  /** 这天的块：保留的 + 新排的 */
  blocks: PlannedBlock[]
}

function normTask(t: Task): Task {
  const minSeg = Math.max(1, Math.floor(t.minSeg))
  return { ...t, minSeg, maxSeg: Math.max(minSeg, Math.floor(t.maxSeg)) }
}

const byBlock = (a: Block, b: Block) =>
  (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
  a.startMin - b.startMin ||
  a.endMin - b.endMin ||
  a.taskId - b.taskId ||
  (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER)

export interface PlanOptions {
  /**
   * 按开题 4.4 原来的顺序（每日必做 → 作业 → 可调整活动）排。
   * 只给测试对比两种顺序用（evidence/scheduler/cases.json）；应用里一律截止优先（功能分支.md 第 1 节）。
   */
  dailyFirst?: boolean
}

export function planSchedule(input: PlanInput, options: PlanOptions = {}): PlanResult {
  const { now } = input
  const cfg = input.config
  const tasks = input.tasks.filter((t) => t.status === 'active').map(normTask).sort((a, b) => a.id - b.id)
  const routine = [...input.routine].sort((a, b) => a.id - b.id)
  const horizon = planHorizon(now, tasks, cfg)
  const days = new Map<DateStr, DayCourses>(input.days.map((d) => [d.date, d]))
  for (const date of horizon) if (!days.has(date)) throw new RangeError(`缺少 ${date} 的课程（planHorizon 要的每一天都要给）`)

  const nowAbs = absMin(now.date, now.minute)
  const nowCeil = ceil5(now.minute)
  const allBlocks = [...input.blocks].sort(byBlock)
  const kept = allBlocks.filter((b) => isKept(b, now))

  // —— 每天的空闲 ——
  const state = new Map<DateStr, DayState>()
  for (const date of horizon) {
    const day = days.get(date)!
    const from = date === now.date ? nowCeil : 0
    const keptHere = kept.filter((b) => b.date === date)
    const keptSpans = keptHere.map((b): Span => [b.startMin, b.endMin])
    const pieces = freeSlots(day, routine, cfg, from, keptSpans)
    state.set(date, {
      date,
      base: freeSlots(day, routine, cfg, from),
      pieces,
      avail: pieces.map((s): Span => [s[0], s[1]]),
      blocks: keptHere.map((b) => ({ ...b, kept: true })),
    })
  }

  // —— 各任务还要排多少 ——
  const need = new Map<number, number>()
  for (const t of tasks) {
    if (t.kind === 'daily') continue
    const pending = kept.filter((b) => b.taskId === t.id && b.status === 'planned').reduce((n, b) => n + b.endMin - b.startMin, 0)
    need.set(t.id, Math.max(0, t.remainingMin - pending))
  }
  const reduction = new Map(input.reductions.map((r) => [`${r.taskId}@${r.date}`, r.minutes]))
  /** 每日必做这天的目标分钟数（有已同意的减量就用减量） */
  const dailyTarget = (t: Task, date: DateStr) =>
    onWeekday(t.weekdays, date) ? Math.max(0, reduction.get(`${t.id}@${date}`) ?? t.estimateMin) : 0
  /** 每日必做这天还要排多少 = 目标 − 这天保留的块 */
  const dailyNeed = (t: Task, date: DateStr) =>
    Math.max(0, dailyTarget(t, date) - kept.filter((b) => b.taskId === t.id && b.date === date).reduce((n, b) => n + b.endMin - b.startMin, 0))

  const homework = tasks.filter((t) => t.kind === 'homework' && t.deadline)
  const daily = tasks.filter((t) => t.kind === 'daily')
  const flexible = tasks.filter((t) => t.kind === 'flexible')
  const hwOrder = [...homework].sort((a, b) => deadlineAbs(a) - deadlineAbs(b) || a.id - b.id)

  const unplaced: Unplaced[] = []
  const suggestions: ReductionSuggestion[] = []
  const placed: PlannedBlock[] = []

  // —— 放块的小工具 ——

  /** 这个任务这天能用的空闲：裁到 limitEnd 之前；不许进短空闲段时去掉短段；避开同任务的块前后 gapSameTask */
  function usable(st: DayState, t: Task, limitEnd: number, allowShort: boolean): Span[] {
    let spans = clip(st.avail, 0, limitEnd)
    if (!allowShort) spans = intersect(spans, st.pieces.filter(([a, b]) => b - a >= cfg.shortSlot))
    const forbid = st.blocks.filter((b) => b.taskId === t.id).map((b): Span => [b.startMin - cfg.gapSameTask, b.endMin + cfg.gapSameTask])
    return subtract(spans, forbid)
  }

  /** 先偏好时段、再全天 */
  function candidates(spans: Span[], t: Task): Span[] {
    if (t.kind !== 'daily' || !t.preferred) return spans
    return [...intersect(spans, [PREFERRED_RANGE[t.preferred]]), ...spans]
  }

  function addBlock(st: DayState, t: Task, s: number, e: number) {
    st.avail = subtract(st.avail, [[s, e]])
    const b: PlannedBlock = { id: null, taskId: t.id, date: st.date, startMin: s, endMin: e, status: 'planned', kept: false }
    st.blocks.push(b)
    placed.push(b)
  }

  /** 可分段：从最早的空闲开始切，直到今天的量排够或者放不下；返回排了几分钟 */
  function placeSplit(st: DayState, t: Task, quota: number, totalNeed: number, limitEnd: number, allowShort: boolean): number {
    let done = 0
    let left = totalNeed
    while (done < quota && left > 0) {
      let cut: [number, number] | null = null
      for (const [a, b] of candidates(usable(st, t, limitEnd, allowShort), t)) {
        const len = segLen(b - a, quota - done, left, t.minSeg, t.maxSeg)
        if (len !== null) {
          cut = [a, len]
          break
        }
      }
      if (!cut) break
      addBlock(st, t, cut[0], cut[0] + cut[1])
      done += cut[1]
      left -= cut[1]
    }
    return done
  }

  /** 不可分段：找第一个够长的连续空档 */
  function placeWhole(st: DayState, t: Task, minutes: number, limitEnd: number, allowShort: boolean): boolean {
    for (const [a, b] of candidates(usable(st, t, limitEnd, allowShort), t)) {
      if (b - a >= minutes) {
        addBlock(st, t, a, a + minutes)
        return true
      }
    }
    return false
  }

  function why(st: DayState, t: Task, missing: number, limitEnd: number, allowShort: boolean): UnplacedReason {
    return total(usable(st, t, limitEnd, allowShort)) >= missing ? 'no_contiguous' : 'no_room'
  }

  /**
   * 作业在第 d 天的分配量（开题 4.4）：
   *   今天或明天截止 → 全部；
   *   否则 D = d 到截止日之间「截止前可用空闲 ≥ 单段最短」的天数，F = 这些天的可用空闲 − 每日必做的分钟数；
   *   D ≥ 2 且 F ≥ ampleRatio × 剩余 → ⌈剩余 ÷ D⌉ 取整到 10 分钟（不少于单段最短），否则全部。
   *   分完剩下的没法按单段规则切开（比如只剩 10 分钟），就今天全做。
   */
  function dayQuota(t: Task, d: DateStr, R: number): number {
    const dl = t.deadline!
    if (dayNumber(dl.date) <= dayNumber(d) + 1) return R
    let D = 0
    let F = 0
    for (const e of horizon) {
      if (e < d) continue
      if (e > dl.date) break
      const st = state.get(e)!
      const lim = e === dl.date ? clockMin(dl.time) : 1440
      const spans = clip(st.pieces.filter(([a, b]) => b - a >= cfg.shortSlot), 0, lim).filter(([a, b]) => b - a >= t.minSeg)
      const f = total(spans)
      if (f < t.minSeg) continue
      D++
      F += Math.max(0, f - daily.reduce((n, x) => n + dailyNeed(x, e), 0))
    }
    if (D < 2 || F < cfg.ampleRatio * R) return R
    const q = Math.min(R, Math.max(ceil10(R / D), t.minSeg))
    return canSplit(R - q, t.minSeg, t.maxSeg) ? q : R
  }

  // —— 逐天三轮 ——
  for (const d of horizon) {
    const st = state.get(d)!

    // ① 课程作业：截止早的先排
    const homeworkRound = () => {
      for (const t of hwOrder) {
        const R = need.get(t.id) ?? 0
        if (R <= 0) continue
        const dl = t.deadline!
        if (deadlineAbs(t) <= nowAbs) {
          if (d === now.date) unplaced.push({ taskId: t.id, date: d, minutes: R, reason: 'overdue' })
          continue
        }
        if (d > dl.date) continue
        const limitEnd = d === dl.date ? clockMin(dl.time) : 1440
        if (t.splittable) {
          const q = dayQuota(t, d, R)
          const got = placeSplit(st, t, q, R, limitEnd, false)
          need.set(t.id, R - got)
          if (got < q) unplaced.push({ taskId: t.id, date: d, minutes: q - got, reason: why(st, t, q - got, limitEnd, false) })
        } else if (placeWhole(st, t, R, limitEnd, false)) {
          need.set(t.id, 0)
        } else {
          unplaced.push({ taskId: t.id, date: d, minutes: R, reason: why(st, t, R, limitEnd, false) })
        }
      }
    }

    // ② 每日必做
    const dailyRound = () => {
      for (const t of daily) {
        const target = dailyTarget(t, d)
        const n = dailyNeed(t, d)
        if (n <= 0) continue
        let missing: number
        let to: number
        if (t.splittable) {
          missing = n - placeSplit(st, t, n, n, 1440, true)
          to = target - missing
        } else if (placeWhole(st, t, n, 1440, true)) {
          missing = 0
          to = target
        } else {
          missing = n
          const longest = Math.max(0, ...usable(st, t, 1440, true).map(([a, b]) => b - a))
          const extra = floor5(Math.min(longest, n))
          to = target - n + (extra >= 10 ? extra : 0)
        }
        if (missing > 0) {
          unplaced.push({ taskId: t.id, date: d, minutes: missing, reason: why(st, t, missing, 1440, true) })
          suggestions.push({ taskId: t.id, date: d, from: target, to: Math.max(0, to) })
        }
      }
    }

    if (options.dailyFirst) {
      dailyRound()
      homeworkRound()
    } else {
      homeworkRound()
      dailyRound()
    }

    // ③ 可调整活动：只排今天
    if (d === now.date) {
      for (const t of flexible) {
        const R = need.get(t.id) ?? 0
        if (R <= 0) continue
        let got: number
        if (t.splittable) got = placeSplit(st, t, R, R, 1440, false)
        else got = placeWhole(st, t, R, 1440, false) ? R : 0
        need.set(t.id, R - got)
        if (got < R) unplaced.push({ taskId: t.id, date: d, minutes: R - got, reason: why(st, t, R - got, 1440, false) })
      }
    }
  }

  const risks = deadlineRisks(homework, {
    nowAbs,
    horizon,
    baseFree: new Map(horizon.map((date) => [date, state.get(date)!.base])),
    kept,
    placed,
  })

  return {
    horizon,
    blocks: horizon.flatMap((date) => state.get(date)!.blocks).sort(byBlock),
    free: horizon.map((date) => ({ date, slots: state.get(date)!.base })),
    unplaced,
    risks,
    suggestions,
  }
}
