/**
 * 排程结果的独立校验器（SPEC-SC-2、SC-4）。200 组随机测试和 smoke 用它判断排程对不对。
 *
 * 故意不复用 interval.ts / free.ts / plan.ts 的代码：每天开一个 1440 格的数组，逐分钟标出占用，
 * 再按规则一条条查。两套写法算出来一致，才能说明排程没有和校验器「一起错」。
 *
 * 查的内容
 *   重叠     新排的块不碰课程、作息固定项、临时活动、它们的缓冲、保留的块，新块之间也不重叠；
 *            都在作息窗口里、在当前时刻（向上取整到 5 分钟）之后、在长度 ≥ minFreeSlot 的空闲段里
 *   截止     作业的块在截止前结束；可调整活动只排今天
 *   分段     可分段：每段 ≤ 单段最长；短于单段最短的最多一段，而且有它就说明任务排完了；
 *            不可分段：最多一块，长度等于要排的全部；同一任务同一天两块隔 ≥ gapSameTask；
 *            作业和可调整活动不进短于 shortSlot 的空闲段
 *   账目     保留的块（已勾选、已开始、钉住的）原样留着；每日必做 已排 + 未排 = 当天要做的；作业新排的不超过要排的
 *   风险     截止在排程范围里的作业：截止前排不完 ⇔ 有风险提示，且 shortfall、planned、截止前空闲、gap 都对得上；
 *            已过截止的一定有提示
 */
import { dayNumber, weekdayOf, type DateStr } from '../timetable'
import type { Block, PlanInput, PlanResult, PlannedBlock, Task } from './types'

export interface CheckStats {
  newBlocks: number
  keptBlocks: number
  /** 截止在排程范围里、没过截止的作业 */
  homeworkJudged: number
  /** 其中截止前排不完的 */
  unfinished: number
  /** 排不完且有风险提示的 */
  unfinishedWithRisk: number
  overdue: number
  dailySuggestions: number
}

export interface CheckReport {
  ok: boolean
  violations: string[]
  stats: CheckStats
}

const DAY = 1440

function hm(clock: string): number {
  if (clock === '24:00') return DAY
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

const at = (date: DateStr, min: number) => dayNumber(date) * DAY + min
const len = (b: Block) => b.endMin - b.startMin
const txt = (b: Block) => `${b.date} ${b.startMin}–${b.endMin}（任务 ${b.taskId}）`
const has = (mask: number, date: DateStr) => ((mask >> (weekdayOf(date) - 1)) & 1) === 1

/** 一天的格子：每一格是这一分钟能不能安排 */
interface DayGrid {
  /** 只看课程、作息、缓冲、窗口、当前时刻 */
  base: Uint8Array
  /** 再扣掉保留的块 */
  open: Uint8Array
  /** 每一分钟所在空闲段（open 里连续为 1 的一段）的长度；不空闲是 0 */
  runOpen: Int32Array
  runBase: Int32Array
}

function runs(mask: Uint8Array): Int32Array {
  const out = new Int32Array(DAY)
  let i = 0
  while (i < DAY) {
    if (!mask[i]) {
      i++
      continue
    }
    let j = i
    while (j < DAY && mask[j]) j++
    out.fill(j - i, i, j)
    i = j
  }
  return out
}

export function checkPlan(input: PlanInput, result: PlanResult): CheckReport {
  const v: string[] = []
  const cfg = input.config
  const { now } = input
  const nowAt = at(now.date, now.minute)
  const nowFrom = Math.ceil(now.minute / 5) * 5
  const ws = hm(cfg.dayStart)
  const we = hm(cfg.dayEnd)
  const tasks = new Map<number, Task>(input.tasks.filter((t) => t.status === 'active').map((t) => [t.id, t]))
  const horizon = result.horizon
  const inHorizon = new Set(horizon)
  const lastDay = horizon[horizon.length - 1]

  // —— 排程范围：从今天起连续的几天 ——
  if (horizon[0] !== now.date) v.push(`排程范围没有从今天开始：${horizon[0]}`)
  for (let i = 1; i < horizon.length; i++) {
    if (dayNumber(horizon[i]) !== dayNumber(horizon[i - 1]) + 1) v.push(`排程范围不连续：${horizon[i - 1]} → ${horizon[i]}`)
  }
  if (horizon.length > Math.max(1, cfg.horizonDays)) v.push(`排程范围超过了 ${cfg.horizonDays} 天`)

  // —— 保留的块：自己按规则重新判断 ——
  const keptIn = input.blocks.filter(
    (b) => b.status === 'done' || b.pinned === true || b.date < now.date || (b.date === now.date && b.startMin < now.minute),
  )
  const keptOut = result.blocks.filter((b) => b.kept)
  const keptExpect = keptIn.filter((b) => inHorizon.has(b.date))
  const key = (b: Block) => `${b.id}|${b.taskId}|${b.date}|${b.startMin}|${b.endMin}|${b.status}`
  const a1 = keptExpect.map(key).sort().join(',')
  const a2 = keptOut.map(key).sort().join(',')
  if (a1 !== a2) v.push(`保留的块不对：应为 [${a1}]，结果是 [${a2}]`)

  // —— 逐天格子 ——
  const grids = new Map<DateStr, DayGrid>()
  for (const date of horizon) {
    const day = input.days.find((d) => d.date === date)
    const base = new Uint8Array(DAY)
    const from = Math.max(ws, date === now.date ? nowFrom : 0)
    for (let m = from; m < Math.min(we, DAY); m++) base[m] = 1
    const block = (s: number, e: number) => {
      for (let m = Math.max(0, s); m < Math.min(DAY, e); m++) base[m] = 0
    }
    for (const c of day?.courses ?? []) {
      block(c.startMin - cfg.beforeClass, c.endMin + cfg.afterClassTravel + cfg.afterClassRest)
    }
    for (const r of input.routine) {
      if (!has(r.weekdays, date)) continue
      block(hm(r.start), hm(r.end) + (r.bufferAfter ?? cfg.afterOther))
    }
    for (const x of day?.extra ?? []) block(x.startMin, x.endMin + cfg.afterOther)

    const open = base.slice()
    for (const b of keptIn) if (b.date === date) for (let m = b.startMin; m < b.endMin; m++) open[m] = 0
    // 太短的空闲段不用
    const rb = runs(base)
    const ro = runs(open)
    for (let m = 0; m < DAY; m++) {
      if (rb[m] < cfg.minFreeSlot) base[m] = 0
      if (ro[m] < cfg.minFreeSlot) open[m] = 0
    }
    grids.set(date, { base, open, runOpen: runs(open), runBase: runs(base) })
  }

  // —— 结果里报的空闲段和格子一致 ——
  for (const f of result.free) {
    const g = grids.get(f.date)
    if (!g) {
      v.push(`空闲段的日期不在排程范围里：${f.date}`)
      continue
    }
    const mask = new Uint8Array(DAY)
    for (const [s, e] of f.slots) for (let m = s; m < e; m++) mask[m] = 1
    for (let m = 0; m < DAY; m++) {
      if (mask[m] !== g.base[m]) {
        v.push(`${f.date} 的空闲段和逐分钟算的不一致（第 ${m} 分钟）`)
        break
      }
    }
  }

  // —— 新排的块 ——
  const fresh = result.blocks.filter((b) => !b.kept)
  const used = new Map<DateStr, Uint8Array>()
  for (const b of fresh) {
    const t = tasks.get(b.taskId)
    if (!t) {
      v.push(`给不存在或不活跃的任务排了块：${txt(b)}`)
      continue
    }
    // 新块的 id：planSchedule 出来是 null，replan 写库以后换成库里的 id
    if (b.status !== 'planned') v.push(`新块的状态应该是 planned：${txt(b)}`)
    if (b.id !== null && keptIn.some((k) => k.id === b.id)) v.push(`新块用了保留块的 id：${txt(b)}`)
    if (!inHorizon.has(b.date)) {
      v.push(`块不在排程范围里：${txt(b)}`)
      continue
    }
    if (!(b.endMin > b.startMin)) {
      v.push(`块的长度不对：${txt(b)}`)
      continue
    }
    const g = grids.get(b.date)!
    const u = used.get(b.date) ?? new Uint8Array(DAY)
    used.set(b.date, u)
    let bad = false
    for (let m = b.startMin; m < b.endMin; m++) {
      if (!g.open[m]) bad = true
      if (u[m]) v.push(`新块之间重叠：${txt(b)}，第 ${m} 分钟`)
      u[m] = 1
    }
    if (bad) v.push(`块和课程 / 作息 / 缓冲 / 保留的块重叠，或不在可用空闲里：${txt(b)}`)
    if (t.kind !== 'daily' && !bad && g.runOpen[b.startMin] < cfg.shortSlot) {
      v.push(`作业 / 可调整活动排进了短于 ${cfg.shortSlot} 分钟的空闲段：${txt(b)}`)
    }
    if (t.kind === 'homework' && t.deadline && at(b.date, b.endMin) > at(t.deadline.date, hm(t.deadline.time))) {
      v.push(`作业的块在截止之后：${txt(b)}`)
    }
    if (t.kind === 'flexible' && b.date !== now.date) v.push(`可调整活动排到了今天以后：${txt(b)}`)
  }

  // —— 同一任务同一天的间隔 ——
  const byTaskDay = new Map<string, PlannedBlock[]>()
  for (const b of result.blocks) {
    const k = `${b.taskId}@${b.date}`
    byTaskDay.set(k, [...(byTaskDay.get(k) ?? []), b])
  }
  for (const list of byTaskDay.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [x, y] = [list[i], list[j]] as const
        if (x.kept && y.kept) continue
        const sep = Math.max(y.startMin - x.endMin, x.startMin - y.endMin)
        if (sep < cfg.gapSameTask) v.push(`同一任务同一天两段隔得不够 ${cfg.gapSameTask} 分钟：${txt(x)} 和 ${txt(y)}`)
      }
    }
  }

  // —— 分段规则 ——
  const segRules = (t: Task, list: Block[], need: number, where: string) => {
    const sorted = [...list].sort((a, b) => at(a.date, a.startMin) - at(b.date, b.startMin))
    const sum = sorted.reduce((n, b) => n + len(b), 0)
    if (sum > need) v.push(`${where}排多了：要 ${need}，排了 ${sum}`)
    if (!t.splittable) {
      if (sorted.length > 1) v.push(`${where}不可分段却排了 ${sorted.length} 块`)
      if (sorted.length === 1 && len(sorted[0]) !== need) v.push(`${where}不可分段，块长 ${len(sorted[0])} ≠ 要排的 ${need}`)
      return
    }
    const minSeg = Math.max(1, t.minSeg)
    const maxSeg = Math.max(minSeg, t.maxSeg)
    for (const b of sorted) if (len(b) > maxSeg) v.push(`${where}一段超过单段最长 ${maxSeg}：${txt(b)}`)
    // 短于单段最短的段最多一段，而且只能是「排完任务剩下的全部」
    const short = sorted.filter((b) => len(b) < minSeg)
    if (short.length > 1) v.push(`${where}有 ${short.length} 段短于单段最短 ${minSeg}：${short.map(txt).join('、')}`)
    if (short.length === 1 && sum !== need) v.push(`${where}一段短于单段最短 ${minSeg}，而且任务没排完：${txt(short[0])}`)
    // 要排的本来能按规则切开（存在 k 使 k × 最短 ≤ 要排的 ≤ k × 最长）就不许留零头
    const splittable = need === 0 || Math.ceil(need / maxSeg) <= Math.floor(need / minSeg)
    if (short.length === 1 && splittable) {
      v.push(`${where}留了零头段 ${txt(short[0])}，但这个任务本来可以按规则切开`)
    }
  }
  const pendingOf = (id: number) => keptIn.filter((b) => b.taskId === id && b.status === 'planned').reduce((n, b) => n + len(b), 0)

  for (const t of tasks.values()) {
    if (t.kind === 'daily') {
      for (const date of horizon) {
        const red = input.reductions.find((r) => r.taskId === t.id && r.date === date)
        const target = has(t.weekdays, date) ? Math.max(0, red ? red.minutes : t.estimateMin) : 0
        const keptMin = keptIn.filter((b) => b.taskId === t.id && b.date === date).reduce((n, b) => n + len(b), 0)
        const need = Math.max(0, target - keptMin)
        const mine = fresh.filter((b) => b.taskId === t.id && b.date === date)
        const got = mine.reduce((n, b) => n + len(b), 0)
        const miss = result.unplaced.filter((u) => u.taskId === t.id && u.date === date).reduce((n, u) => n + u.minutes, 0)
        const where = `每日必做 ${t.id} 在 ${date} `
        if (got + miss !== need) v.push(`${where}已排 ${got} + 未排 ${miss} ≠ 要做的 ${need}`)
        const sug = result.suggestions.filter((s) => s.taskId === t.id && s.date === date)
        if ((miss > 0) !== (sug.length === 1)) v.push(`${where}放不下时应有且只有一条减量建议（未排 ${miss}，建议 ${sug.length} 条）`)
        for (const s of sug) if (!(s.to < s.from && s.to >= 0 && s.from === target)) v.push(`${where}减量建议不对：${s.from} → ${s.to}`)
        segRules(t, mine, need, where)
      }
    } else {
      const need = Math.max(0, t.remainingMin - pendingOf(t.id))
      segRules(t, fresh.filter((b) => b.taskId === t.id), need, `任务 ${t.id} `)
    }
  }

  // —— 截止风险 ——
  const stats: CheckStats = {
    newBlocks: fresh.length,
    keptBlocks: keptOut.length,
    homeworkJudged: 0,
    unfinished: 0,
    unfinishedWithRisk: 0,
    overdue: 0,
    dailySuggestions: result.suggestions.length,
  }
  const riskOf = (id: number) => result.risks.filter((r) => r.taskId === id)
  for (const t of tasks.values()) {
    if (t.kind !== 'homework' || !t.deadline || t.remainingMin <= 0) continue
    const dl = at(t.deadline.date, hm(t.deadline.time))
    const rs = riskOf(t.id)
    if (rs.length > 1) v.push(`作业 ${t.id} 有 ${rs.length} 条风险`)
    const r = rs[0]
    if (dl <= nowAt) {
      stats.overdue++
      if (!r || !r.overdue || r.shortfall !== t.remainingMin) v.push(`作业 ${t.id} 已过截止，应有 overdue 风险、shortfall = 剩余`)
      continue
    }
    if (t.deadline.date > lastDay) {
      if (r) v.push(`作业 ${t.id} 截止在排程范围之后，不该判风险`)
      continue
    }
    stats.homeworkJudged++
    const before = (b: Block) => Math.max(0, Math.min(at(b.date, b.endMin), dl) - at(b.date, b.startMin))
    const pending = keptIn.filter((b) => b.taskId === t.id && b.status === 'planned').reduce((n, b) => n + before(b), 0)
    const got = fresh.filter((b) => b.taskId === t.id).reduce((n, b) => n + before(b), 0)
    const planned = pending + got
    const unfinished = planned < t.remainingMin
    if (unfinished) stats.unfinished++
    if (unfinished && r) stats.unfinishedWithRisk++
    if (unfinished !== Boolean(r)) {
      v.push(`作业 ${t.id}：截止前排了 ${planned} / 剩余 ${t.remainingMin}，风险提示${r ? '有' : '没有'}，不一致`)
      continue
    }
    if (!r) continue
    let freeBefore = 0
    for (const date of horizon) {
      if (date > t.deadline.date) break
      const g = grids.get(date)!
      const lim = date === t.deadline.date ? hm(t.deadline.time) : DAY
      for (let m = 0; m < lim; m++) freeBefore += g.base[m]
    }
    const expect = {
      planned,
      shortfall: t.remainingMin - planned,
      freeBeforeDeadline: freeBefore,
      gap: t.remainingMin - pending - freeBefore,
      overdue: false,
    }
    for (const [k, want] of Object.entries(expect)) {
      const got2 = (r as unknown as Record<string, unknown>)[k]
      if (got2 !== want) v.push(`作业 ${t.id} 的风险 ${k} 应为 ${want}，结果是 ${String(got2)}`)
    }
    if (r.shortfall < r.gap) v.push(`作业 ${t.id} 的 shortfall < gap`)
  }
  for (const r of result.risks) {
    const t = tasks.get(r.taskId)
    if (!t || t.kind !== 'homework') v.push(`风险指向了不是作业的任务 ${r.taskId}`)
  }
  for (const u of result.unplaced) if (!(u.minutes > 0)) v.push(`未排的分钟数应 > 0：任务 ${u.taskId} ${u.date}`)

  return { ok: v.length === 0, violations: v, stats }
}
