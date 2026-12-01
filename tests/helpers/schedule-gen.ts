/**
 * 排程的随机数据生成器（T-P1-04，SPEC-SC-2/3/4）：给一个种子，生成一组课表、作息、任务、已有的块。
 * 同一个种子永远生成同一组数据（mulberry32），所以 200 组测试出问题时可以按种子复现。
 *
 * 刻意造的情况（统计在 property_200.json 的 coverage 里）
 *   课表     每天 0–5 段课（含晚课、偶尔重叠的调课），周末常常没课
 *   作息     窗口 06:00–08:00 开始、21:30–24:00 结束；2–5 个固定项（有的只在某几天、有的缓冲改过）；临时活动
 *   配置     四成的组改过缓冲、短段阈值、间隔、充裕倍数、排程天数
 *   现在     白天、清早（窗口还没开始）、深夜（窗口已经结束）
 *   任务     1–10 个，三类混合；可分段 / 不可分段；单段最短最长各不相同；偏好时段；只在某几天做的每日必做；
 *            截止从「已经过了」「今天」「明天」到十几天以后（超出排程范围）；一批耗时远超空闲的（截止紧张）
 *   已有的块 已勾选的（过去的和将来的）、已开始的、过去没勾的（等待反馈）、将来没勾的（应被重排）
 *   减量     已同意的每日必做减量
 */
import {
  DEFAULT_SCHEDULE_CONFIG,
  planHorizon,
  type Block,
  type DailyReduction,
  type DayCourses,
  type PlanInput,
  type RoutineItem,
  type ScheduleConfig,
  type Task,
} from '@shared/schedule'
import { DEFAULT_PERIOD_RULE, addDays, derivePeriods, toMinutes } from '@shared/timetable'

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PERIODS = derivePeriods(DEFAULT_PERIOD_RULE)
const RANGES: [number, number][] = [
  [1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [1, 3], [3, 5], [6, 8], [9, 9], [2, 4],
]

const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export interface GenCase {
  seed: number
  input: PlanInput
  /** 这组里造了哪些情况 */
  tags: string[]
}

export function genCase(seed: number): GenCase {
  const rnd = mulberry32(seed * 7919 + 17)
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
  const chance = (p: number) => rnd() < p
  const step5 = (a: number, b: number) => int(Math.ceil(a / 5), Math.floor(b / 5)) * 5
  const tags = new Set<string>()

  // —— 配置 ——
  let config: ScheduleConfig = { ...DEFAULT_SCHEDULE_CONFIG }
  if (chance(0.4)) {
    tags.add('custom_config')
    const minSeg = pick([20, 30, 30, 40])
    config = {
      ...config,
      dayStart: pick(['06:00', '06:30', '07:00', '07:30', '08:00']),
      dayEnd: pick(['21:30', '22:00', '23:00', '23:30', '24:00']),
      beforeClass: pick([0, 10, 15, 20]),
      afterClassTravel: pick([0, 10, 15]),
      afterClassRest: pick([0, 10, 20, 30]),
      afterOther: pick([0, 5, 10, 15]),
      minFreeSlot: pick([10, 15, 20, 25]),
      shortSlot: pick([20, 30, 30, 40]),
      gapSameTask: pick([0, 10, 20, 30]),
      defaultMinSeg: minSeg,
      defaultMaxSeg: minSeg + 30,
      ampleRatio: pick([1, 1.5, 2, 3]),
      horizonDays: pick([3, 7, 14, 14]),
    }
  }

  // —— 今天、现在 ——
  const today = addDays('2026-09-07', int(0, 120))
  let minute: number
  const r = rnd()
  if (r < 0.1) {
    minute = int(5 * 60, 7 * 60 + 30)
    tags.add('now_early')
  } else if (r < 0.2) {
    minute = int(22 * 60 + 30, 23 * 60 + 59)
    tags.add('now_late')
  } else {
    minute = int(7 * 60, 22 * 60)
  }
  const now = { date: today, minute }

  // —— 作息 ——
  const routine: RoutineItem[] = []
  const addRoutine = (name: string, s: number, e: number) => {
    const item: RoutineItem = {
      id: routine.length + 1,
      name,
      start: clock(s),
      end: clock(e),
      weekdays: 127,
      bufferAfter: null,
    }
    if (chance(0.2)) {
      item.weekdays = int(1, 127)
      tags.add('routine_weekdays')
    }
    const b = rnd()
    if (b < 0.2) item.bufferAfter = 0
    else if (b < 0.3) item.bufferAfter = pick([5, 20, 30])
    routine.push(item)
  }
  if (chance(0.7)) addRoutine('早饭', step5(6 * 60 + 30, 7 * 60 + 40), 0)
  if (chance(0.9)) addRoutine('午饭午休', step5(11 * 60 + 20, 12 * 60), 0)
  if (chance(0.9)) addRoutine('晚饭', step5(17 * 60, 18 * 60), 0)
  if (chance(0.4)) addRoutine('跑步', step5(6 * 60, 21 * 60), 0)
  if (chance(0.3)) addRoutine('社团', step5(12 * 60, 21 * 60), 0)
  for (const it of routine) {
    const s = toMinutes(it.start)
    const e = Math.min(23 * 60 + 55, s + step5(15, it.name.includes('午') ? 120 : 70))
    it.end = clock(e)
  }

  // —— 任务 ——
  const tasks: Task[] = []
  const nTasks = int(1, 10)
  for (let i = 0; i < nTasks; i++) {
    const id = i + 1 + int(0, 3) * 100 // id 不连续，顺序也不按创建
    if (tasks.some((t) => t.id === id)) continue
    const k = rnd()
    const kind = k < 0.5 ? 'homework' : k < 0.75 ? 'daily' : 'flexible'
    const minSeg = pick([20, 25, 30, 30, 30, 40, 45])
    const base: Task = {
      id,
      title: `任务${id}`,
      kind,
      deadline: null,
      estimateMin: 60,
      remainingMin: 60,
      splittable: true,
      minSeg,
      maxSeg: minSeg + pick([0, 15, 30, 30, 60]),
      preferred: null,
      weekdays: 127,
      status: chance(0.08) ? pick(['done', 'archived'] as const) : 'active',
    }
    if (kind === 'homework') {
      const huge = chance(0.2)
      base.estimateMin = huge ? step5(300, 900) : step5(10, 240)
      if (huge) tags.add('homework_huge')
      base.remainingMin = chance(0.3) ? step5(5, base.estimateMin) : base.estimateMin
      base.splittable = chance(0.8)
      tags.add(base.splittable ? 'homework_splittable' : 'homework_whole')
      const d = rnd()
      const offset = d < 0.06 ? -int(1, 3) : d < 0.3 ? 0 : d < 0.55 ? 1 : d < 0.8 ? int(2, 4) : d < 0.94 ? int(5, 10) : int(15, 20)
      const time = chance(0.1) ? '00:00' : clock(int(48, 143) * 10)
      base.deadline = { date: addDays(today, offset), time }
      if (offset < 0 || (offset === 0 && toMinutes(time) <= minute)) tags.add('homework_overdue')
      if (offset >= 15) tags.add('deadline_beyond_horizon')
      if (offset >= 2) tags.add('homework_multi_day')
    } else if (kind === 'daily') {
      base.estimateMin = step5(10, 60)
      base.remainingMin = base.estimateMin
      base.splittable = chance(0.15)
      base.preferred = pick([null, null, 'morning', 'afternoon', 'evening'] as const)
      if (base.preferred) tags.add('daily_preferred')
      if (chance(0.3)) {
        base.weekdays = int(1, 127)
        tags.add('daily_weekdays')
      }
    } else {
      base.estimateMin = step5(15, 300)
      base.remainingMin = chance(0.3) ? step5(5, base.estimateMin) : base.estimateMin
      base.splittable = chance(0.8)
    }
    tasks.push(base)
  }

  // —— 已有的块 ——
  const blocks: Block[] = []
  let blockId = 1
  for (const t of tasks) {
    if (!chance(0.35)) continue
    for (let j = int(1, 2); j > 0; j--) {
      const offset = pick([-1, 0, 0, 0, 1, 2])
      const s = step5(6 * 60, 22 * 60)
      const b: Block = {
        id: blockId++ * 10 + int(0, 9),
        taskId: t.id,
        date: addDays(today, offset),
        startMin: s,
        endMin: s + step5(15, 60),
        status: chance(0.4) ? 'done' : 'planned',
      }
      blocks.push(b)
      if (b.status === 'done') tags.add(offset > 0 || (offset === 0 && s >= minute) ? 'block_done_future' : 'block_done_past')
      else if (offset < 0 || (offset === 0 && b.endMin <= minute)) tags.add('block_waiting_feedback')
      else if (offset === 0 && s < minute) tags.add('block_in_progress')
      else tags.add('block_future_planned')
    }
  }

  // —— 已同意的减量 ——
  const reductions: DailyReduction[] = []
  for (const t of tasks) {
    if (t.kind === 'daily' && chance(0.2)) {
      reductions.push({ taskId: t.id, date: today, minutes: step5(0, t.estimateMin) })
      tags.add('reduction')
    }
  }

  // —— 课程 ——
  const days: DayCourses[] = planHorizon(now, tasks, config).map((date, i) => {
    const courses = []
    if (!chance(0.25)) {
      const used = new Set<number>()
      for (let c = int(1, 5); c > 0; c--) {
        const ri = int(0, RANGES.length - 1)
        if (used.has(ri)) continue
        used.add(ri)
        const [a, b] = RANGES[ri]
        courses.push({ startMin: toMinutes(PERIODS[a - 1].start), endMin: toMinutes(PERIODS[b - 1].end), name: `课${a}-${b}` })
      }
    }
    const day: DayCourses = { date, courses }
    if (i === 0 && chance(0.15)) {
      const s = step5(8 * 60, 21 * 60)
      day.extra = [{ startMin: s, endMin: s + step5(30, 120), name: '班会' }]
      tags.add('extra_event')
    }
    return day
  })
  if (days.length > 1) tags.add('multi_day_horizon')

  return { seed, input: { now, config, routine, tasks, blocks, reductions, days }, tags: [...tags].sort() }
}

/** 把输入里各个数组的顺序打乱（同一个种子打乱方式一样），用来验证结果和输入顺序无关 */
export function shuffleInput(input: PlanInput, seed: number): PlanInput {
  const rnd = mulberry32(seed * 31 + 5)
  const shuffle = <T>(xs: readonly T[]): T[] => {
    const a = [...xs]
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  return {
    ...input,
    routine: shuffle(input.routine),
    tasks: shuffle(input.tasks),
    blocks: shuffle(input.blocks),
    reductions: shuffle(input.reductions),
    days: shuffle(input.days).map((d) => ({ ...d, courses: shuffle(d.courses) })),
  }
}
