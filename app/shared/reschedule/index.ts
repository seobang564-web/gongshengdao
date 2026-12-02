/**
 * 临时活动与重排确认（6 号分支，开题报告 4.6、5.4）：页面、主进程、测试共用的纯逻辑。不引用 Node / electron。
 *
 * 凡是会挪动已有安排的改动，都先出「方案」，用户确认才生效：
 *   add_event / remove_event         加 / 删临时活动（班会）          ← 14 号 add_event
 *   add_override / remove_override   加 / 撤销调课（撤销停课 = 课回来了） ← 14 号 report_course_change
 *   reduce_daily                     每日必做当天减量                  ← 14 号 reduce_daily
 *   resolve                          待办卡上标红的段「重新安排」（解开钉住，重排）
 *
 * 方案 = 「这个改动之后重排会写出什么」和「库里现在是什么」的差（主进程在一个一定回滚的保存点里试算，见 app/main/reschedule.ts）。
 * 这里只有比对和文案：diffProposal 比出哪些段挪了、挪到哪、哪些放不下；proposalLines 写成三行卡片（原安排 / 新增活动 / 建议调整）。
 */
import { isKept, findConflicts, spanText, type Block, type DeadlineRisk, type EventInput, type Now, type PlanInput, type PlanResult, type Task, type TaskKind, type Unplaced } from '../schedule'
import type { DateStr, OverrideInput } from '../timetable'
import { minutesText, relativeDay, type Titled } from '../todo'

export type Change =
  | { kind: 'add_event'; event: EventInput }
  | { kind: 'remove_event'; id: number }
  | { kind: 'add_override'; override: OverrideInput; replace?: boolean }
  | { kind: 'remove_override'; id: number }
  | { kind: 'reduce_daily'; taskId: number; date: DateStr; minutes: number }
  | { kind: 'resolve'; blockIds: number[] }

export type ChangeKind = Change['kind']
export const CHANGE_KINDS = ['add_event', 'remove_event', 'add_override', 'remove_override', 'reduce_daily', 'resolve'] as const satisfies readonly ChangeKind[]

/** 三行卡片中间那一行的名字 */
export const CAUSE_LABELS: Record<ChangeKind, string> = {
  add_event: '新增活动',
  remove_event: '取消活动',
  add_override: '调课',
  remove_override: '撤销调课',
  reduce_daily: '减量',
  resolve: '冲突',
}

export type ProposalOrigin = 'manual' | 'chat'

/** 一段时间：当地日期 + 当天第几分钟 */
export interface Slot {
  date: DateStr
  startMin: number
  endMin: number
}
export interface BlockRef extends Slot {
  blockId: number
}
export interface TaskRef {
  taskId: number
  title: string
  kind: TaskKind
}
/** 原安排 → 建议调整 */
export interface ProposalMove extends TaskRef {
  /** 「第 2 段」；只有一段时是空串 */
  seg: string
  from: BlockRef
  to: Slot
}
/** 方案里新排出来的段（比如减量以后背单词放进去了） */
export interface ProposalAdd extends TaskRef {
  to: Slot
}
/** 原来有、方案里放不下了 */
export interface ProposalRemove extends TaskRef {
  seg: string
  from: BlockRef
}
/** 原安排里和这次改动冲突的段 */
export interface ProposalConflict extends TaskRef {
  seg: string
  from: BlockRef
  with: string
}

/** 方案的内容（主进程再加上 id、改动本身、来源） */
export interface ProposalBody {
  kind: ChangeKind
  /** 按哪个时刻算的 */
  now: Now
  /** 三行卡片的中间一行：「新增活动 · 班会 19:30–20:00」 */
  cause: { label: string; text: string }
  moves: ProposalMove[]
  added: ProposalAdd[]
  removed: ProposalRemove[]
  /** 和这次改动冲突的原阶段（「暂不调整」时它们留在原地、标红）；resolve 是要重新安排的那几段 */
  conflicts: ProposalConflict[]
  /** 冲突了但挪不了的段：已经开始了（开题 4.4 只动当前时刻之后），或者别的改动钉住的 */
  stuck: ProposalConflict[]
  /** 方案里新出现的放不下（和改动前的排程比） */
  unplaced: Titled<Unplaced>[]
  /** 方案里新出现或变大的截止风险 */
  risks: Titled<DeadlineRisk>[]
  /** 不拦的提醒：活动和课程重叠、调课撞课 */
  warnings: string[]
  /** 减量方案：原来几分钟、减到几分钟 */
  reduce?: { taskId: number; title: string; date: DateStr; from: number; to: number }
  /** false = 什么都不用挪，可以直接生效（5.4：add_event 没有冲突时当新增类处理） */
  needsConfirm: boolean
}

export interface Proposal extends ProposalBody {
  /** 随机 id：重启以后旧卡片上的 id 不会撞上新方案 */
  id: string
  createdAt: number
  change: Change
  origin: ProposalOrigin
}

/** 生效以后写进库的东西（14 号「一键撤销」用：加的活动 id、加的调课 id） */
export interface Applied {
  eventId?: number
  overrideId?: number
}

/**
 * 确认 / 暂不调整的结果
 *   stale    方案生成以后安排变了（时间过去了、别处改了任务）：没写库，带回按现在重算的新方案，卡片刷新后再确认
 *   expired  找不到这个方案（重启过、超过 1 小时、已经处理过）
 */
export type ConfirmResult =
  | { ok: true; proposal: Proposal; applied: Applied }
  | { ok: false; reason: 'stale'; proposal: Proposal }
  | { ok: false; reason: 'expired' }

export type KeepResult = { ok: true; proposal: Proposal; applied: Applied; pinned: number[] } | { ok: false; reason: 'expired' }

// —— 比对 ——

export interface DiffInput {
  kind: ChangeKind
  now: Now
  cause: { label: string; text: string }
  warnings: string[]
  /** 全部任务（取名字用） */
  tasks: readonly Task[]
  /** 改动前的排程输入（blocks = 库里现在的块） */
  before: PlanInput
  /** 改动后的排程输入（块还在原位，钉住状态可能变了） */
  after: PlanInput
  /** 改动前、改动后各排一次 */
  baseline: PlanResult
  result: PlanResult
  /** resolve：要重新安排的块 */
  focus?: readonly number[]
  reduce?: ProposalBody['reduce']
}

const byTime = (a: Slot, b: Slot) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.startMin - b.startMin || a.endMin - b.endMin
const sameSlot = (a: Slot, b: Slot) => a.date === b.date && a.startMin === b.startMin && a.endMin === b.endMin
const slotOf = (b: Slot): Slot => ({ date: b.date, startMin: b.startMin, endMin: b.endMin })

/**
 * 比出方案：
 *   会被重排的块 = 改动后还没开始、没勾、没钉住的 planned 块；和改动后新排的块按任务（每日必做按任务 + 日期）对上：
 *   位置一样的算没动，剩下的按时间先后一一配对 = 挪动，多出来的旧块 = 放不下，多出来的新块 = 新增。
 */
export function diffProposal(x: DiffInput): ProposalBody {
  const { now } = x
  const tasks = new Map(x.tasks.map((t) => [t.id, t]))
  const ref = (taskId: number): TaskRef => ({ taskId, title: tasks.get(taskId)?.title ?? '（已删除的任务）', kind: tasks.get(taskId)?.kind ?? 'flexible' })

  // 第几段：按库里这个任务的全部块数（每日必做只数当天的）
  const segOf = (b: Block): string => {
    const t = tasks.get(b.taskId)
    const list = x.before.blocks.filter((y) => y.taskId === b.taskId && (t?.kind !== 'daily' || y.date === b.date)).sort(byTime)
    return list.length > 1 ? `第 ${list.findIndex((y) => y.id === b.id) + 1} 段` : ''
  }
  const groupKey = (b: Block) => (tasks.get(b.taskId)?.kind === 'daily' ? `${b.taskId}@${b.date}` : `${b.taskId}`)

  const movable = x.after.blocks.filter((b) => b.id !== null && b.status === 'planned' && !isKept(b, now))
  const fresh = x.result.blocks.filter((b) => !b.kept)
  const groups = new Map<string, { olds: Block[]; news: Block[] }>()
  const g = (k: string) => groups.get(k) ?? (groups.set(k, { olds: [], news: [] }), groups.get(k)!)
  for (const b of movable) g(groupKey(b)).olds.push(b)
  for (const b of fresh) g(groupKey(b)).news.push(b)

  const moves: ProposalMove[] = []
  const added: ProposalAdd[] = []
  const removed: ProposalRemove[] = []
  for (const { olds, news } of groups.values()) {
    let o = [...olds].sort(byTime)
    let n = [...news].sort(byTime)
    o = o.filter((b) => {
      const i = n.findIndex((y) => sameSlot(y, b))
      if (i < 0) return true
      n.splice(i, 1)
      return false
    })
    const pairs = Math.min(o.length, n.length)
    for (let i = 0; i < pairs; i++) moves.push({ ...ref(o[i].taskId), seg: segOf(o[i]), from: { ...slotOf(o[i]), blockId: o[i].id! }, to: slotOf(n[i]) })
    for (const b of o.slice(pairs)) removed.push({ ...ref(b.taskId), seg: segOf(b), from: { ...slotOf(b), blockId: b.id! } })
    for (const b of n.slice(pairs)) added.push({ ...ref(b.taskId), to: slotOf(b) })
  }
  moves.sort((a, b) => byTime(a.from, b.from) || a.taskId - b.taskId)
  removed.sort((a, b) => byTime(a.from, b.from) || a.taskId - b.taskId)
  added.sort((a, b) => byTime(a.to, b.to) || a.taskId - b.taskId)

  // 冲突：改动后才冲突的原阶段；resolve 是指定的那几段
  const block = new Map(x.after.blocks.filter((b) => b.id !== null).map((b) => [b.id!, b]))
  const was = new Set(findConflicts(x.before).map((c) => c.blockId))
  const nowConflicts = findConflicts(x.after)
  const picked = x.focus ? nowConflicts.filter((c) => x.focus!.includes(c.blockId)) : nowConflicts.filter((c) => !was.has(c.blockId))
  const asConflict = (c: (typeof nowConflicts)[number]): ProposalConflict => ({
    ...ref(c.taskId),
    seg: segOf(block.get(c.blockId)!),
    from: { ...slotOf(c), blockId: c.blockId },
    with: c.with,
  })
  const conflicts = picked.map(asConflict)
  const stuck = picked.filter((c) => isKept(block.get(c.blockId)!, now)).map(asConflict)

  const titled = <T extends { taskId: number }>(v: T): Titled<T> => ({ ...v, title: ref(v.taskId).title, kind: ref(v.taskId).kind })
  const unplaced = x.result.unplaced
    .filter((u) => !x.baseline.unplaced.some((v) => v.taskId === u.taskId && v.date === u.date && v.reason === u.reason && v.minutes >= u.minutes))
    .map(titled)
  const risks = x.result.risks
    .filter((r) => {
      const b = x.baseline.risks.find((v) => v.taskId === r.taskId)
      return !b || r.shortfall > b.shortfall
    })
    .map(titled)

  const needsConfirm =
    x.kind === 'reduce_daily' ||
    x.kind === 'resolve' ||
    moves.length > 0 ||
    added.length > 0 ||
    removed.length > 0 ||
    unplaced.length > 0 ||
    risks.length > 0 ||
    stuck.length > 0

  return {
    kind: x.kind,
    now,
    cause: x.cause,
    moves,
    added,
    removed,
    conflicts,
    stuck,
    unplaced,
    risks,
    warnings: x.warnings,
    ...(x.reduce ? { reduce: x.reduce } : {}),
    needsConfirm,
  }
}

/**
 * 判断两个方案的结果是不是一样（确认时按现在重算，一样才写）：挪哪几段到哪、加哪些、删哪些、放不下的。
 */
export function sameOutcome(a: ProposalBody, b: ProposalBody): boolean {
  const sig = (p: ProposalBody) =>
    JSON.stringify([
      p.moves.map((m) => [m.from.blockId, m.to]),
      p.added.map((m) => [m.taskId, m.to]),
      p.removed.map((m) => m.from.blockId),
      p.unplaced.map((u) => [u.taskId, u.date, u.minutes, u.reason]),
    ])
  return sig(a) === sig(b)
}

/** 「暂不调整」要钉住的块：方案里要挪的、要删的 */
export function blocksToPin(p: ProposalBody): number[] {
  return [...new Set([...p.moves.map((m) => m.from.blockId), ...p.removed.map((m) => m.from.blockId)])].sort((a, b) => a - b)
}

// —— 文案 ——

/** 三行卡片（页面的 RescheduleCard、14 号交回模型的工具结果都用它） */
export interface ProposalLines {
  /** 原安排 */
  before: string[]
  /** 和 before 一一对应：这一行是不是和改动冲突的段（卡片上标红划掉；连带挪动的不标） */
  beforeClash: boolean[]
  /** 中间一行 */
  cause: { label: string; text: string }
  /** 建议调整 */
  after: string[]
  /** 卡片底部：放不下、风险、挪不了的、警告 */
  notes: string[]
}

/** 一段时间说成「19:30–20:30」（今天）/「明天 19:30–20:30」 */
export function slotText(s: Slot, today: DateStr): string {
  const span = spanText([s.startMin, s.endMin])
  return s.date === today ? span : `${relativeDay(s.date, today)} ${span}`
}

const REASON = { no_room: '空闲不够', no_contiguous: '没有够长的连续空档', overdue: '已经过了截止' } as const

export function proposalLines(p: ProposalBody): ProposalLines {
  const today = p.now.date
  const name = (x: { title: string; seg?: string }) => (x.seg ? `${x.title} ${x.seg}` : x.title)
  const before: string[] = []
  const beforeClash: boolean[] = []
  const after: string[] = []
  const notes: string[] = []

  const push = (text: string, clash: boolean) => {
    before.push(text)
    beforeClash.push(clash)
  }
  if (p.reduce) {
    const r = p.reduce
    const day = r.date === today ? '今天' : relativeDay(r.date, today)
    push(`${r.title} ${day} ${r.from} 分钟`, false)
    after.push(r.to === 0 ? `${r.title} ${day}先不做` : `${r.title} ${day}减到 ${r.to} 分钟`)
  }
  const stuckIds = new Set(p.stuck.map((c) => c.from.blockId))
  for (const c of p.conflicts) if (!stuckIds.has(c.from.blockId)) push(`${name(c)} ${slotText(c.from, today)}（和「${c.with}」冲突）`, true)
  const listed = new Set(p.conflicts.map((c) => c.from.blockId))
  for (const m of p.moves) if (!listed.has(m.from.blockId)) push(`${name(m)} ${slotText(m.from, today)}`, false)
  for (const m of p.removed) if (!listed.has(m.from.blockId)) push(`${name(m)} ${slotText(m.from, today)}`, false)
  for (const c of p.stuck) push(`${name(c)} ${slotText(c.from, today)}（已经开始，和「${c.with}」冲突）`, true)

  for (const m of p.moves) after.push(`${name(m)} → ${slotText(m.to, today)}`)
  for (const m of p.added) after.push(`${m.title} 排进 ${slotText(m.to, today)}`)
  for (const m of p.removed) after.push(`${name(m)} 放不下了`)

  if (!before.length) push('没有要挪的安排', false)
  if (!after.length) after.push(p.kind === 'resolve' ? '没有能挪过去的空档，只能留在原处' : '不用调整')

  for (const c of p.stuck) notes.push(`「${name(c)}」已经开始了，没法自动挪：做完了就勾上，没做就点「没做」。`)
  for (const u of p.unplaced) {
    if (u.kind === 'homework') continue
    notes.push(`「${u.title}」${u.date === today ? '今天' : relativeDay(u.date, today)}有 ${minutesText(u.minutes)}排不下（${REASON[u.reason]}）。`)
  }
  for (const r of p.risks) {
    notes.push(r.overdue ? `「${r.title}」已经过了截止。` : `「${r.title}」截止前还差 ${minutesText(r.shortfall)}排不进去。`)
  }
  for (const w of p.warnings) notes.push(w)
  return { before, beforeClash, cause: p.cause, after, notes }
}

/** 用户在卡片上的选择：applied 已按方案生效（包括不用挪、直接生效的）；kept 暂不调整；discarded 放弃 */
export type ProposalResult = 'applied' | 'kept' | 'discarded'

/** 一句话说清这次怎么样了（页面的提示条、10 号聊天卡片处理完以后都用它） */
export function outcomeText(result: ProposalResult, p: ProposalBody): string {
  const what = p.cause.text
  const moved = p.moves.length + p.removed.length + p.added.length > 0
  const tail = moved ? '，安排已按建议调整' : ''
  if (result === 'discarded') {
    return { add_event: '没有加这个活动', remove_event: '活动留着没删', add_override: '没有记这条调课', remove_override: '调课留着没撤销', reduce_daily: '先不减量', resolve: '先留在原处' }[p.kind]
  }
  if (result === 'kept') {
    const stay = '，冲突的段留在原处（待办卡上标红）'
    return {
      add_event: `已加上「${what}」${stay}`,
      remove_event: `已取消「${what}」，其他安排没动`,
      add_override: `已记上调课：${what}${stay}`,
      remove_override: `已撤销调课：${what}${stay}`,
      reduce_daily: '先不减量',
      resolve: '先留在原处',
    }[p.kind]
  }
  return {
    add_event: `已加上「${what}」${tail}`,
    remove_event: `已取消「${what}」${tail}`,
    add_override: `已记上调课：${what}${tail}`,
    remove_override: `已撤销调课：${what}${tail}`,
    reduce_daily: '已按建议减量',
    resolve: '已重新安排',
  }[p.kind]
}
