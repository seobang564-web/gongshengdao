/**
 * 核对页的规则（开题 3.4、SPEC-TT-5）：哪些草稿标黄、怎么解除、什么时候能保存，以及草稿 → 课程录入。
 *
 * 标黄（每条草稿可以有好几条原因，全部解除才算确认完）
 *   low_conf       某个字段置信度 < 0.85              改了这个字段 / 点「确认无误」/ AI 核验和它一致
 *   weeks_invalid  周次解析失败或没识别到周次          只能改成能解析的写法（解析不了存不进库，确认也没用）
 *   overlap        和另一条（或「追加」时和已有的课）同一天、节次重叠、周次有交集
 *                                                      改到不重叠，或点「确认无误」（确实两门都上）
 *   duplicate      同一门课（课程名 + 教师相同）两条重叠 只能删掉一条或改开（同一门课的时段不能重叠，库里也存不进）
 *   ai_mismatch    AI 核验的说法和这条不一样（逐字段） 采用一边（= 改这个字段）/ 自己改 / 确认无误
 *   ai_only        只有 AI 认出了这门课               确认无误才保留（不要就删掉）
 *   local_only     AI 核验时没看到这门课              确认无误
 *   invalid        课程名空、节次超出现在的节数        只能改
 * 「确认无误」记下当时的内容签名；之后再改动这条，确认就作废，按改过的内容重新判断。
 */
import type { CourseInput } from '../timetable/course'
import { parseWeeks } from '../timetable/weeks'
import { sameField } from './score'
import { norm } from './text'
import type { CheckField, Draft, Field } from './types'
import { FIELDS } from './types'

/** 置信度低于这个就标黄 */
export const CONF_THRESHOLD = 0.85

export type FlagKind = 'low_conf' | 'weeks_invalid' | 'overlap' | 'duplicate' | 'ai_mismatch' | 'ai_only' | 'local_only' | 'invalid'

export interface Flag {
  kind: FlagKind
  /** 落在哪个字段上（低置信度、AI 不一致、invalid） */
  field?: CheckField
  /** 给人看的原因 */
  message: string
  /** 重叠的另一条草稿 */
  other?: string
  /** AI 的说法（ai_mismatch） */
  ai?: string
  /** 已解除 */
  resolved: boolean
  /** 能不能靠「确认无误」解除 */
  canConfirm: boolean
}

/** 已有课表里的一个时段（「追加」时拿来查重叠） */
export interface ExistingSlot {
  name: string
  teacher: string
  weekday: number
  startPeriod: number
  endPeriod: number
  weeks: number
}

export interface ReviewContext {
  /** 现在一天几节 */
  periodCount: number
  /** 「追加」模式下和已有课表比；「替换」时传空数组 */
  existing: ExistingSlot[]
}

export const FIELD_NAMES: Record<CheckField, string> = {
  name: '课程名',
  teacher: '教师',
  weeksText: '周次',
  room: '教室',
  time: '星期和节次',
}

const DAY = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function timeText(d: { weekday: number; startPeriod: number; endPeriod: number }): string {
  const p = d.startPeriod === d.endPeriod ? `第 ${d.startPeriod} 节` : `${d.startPeriod}–${d.endPeriod} 节`
  return `${DAY[d.weekday] ?? '?'} ${p}`
}

/** 这条草稿现在的内容签名（「确认无误」时记下，内容变了确认就作废） */
export function signature(d: Draft): string {
  return JSON.stringify([d.name, d.teacher, d.weeksText, d.room, d.weekday, d.startPeriod, d.endPeriod])
}

export function isConfirmed(d: Draft): boolean {
  return d.confirmedSig !== null && d.confirmedSig === signature(d)
}

const courseKey = (name: string, teacher: string) => `${norm(name)}|${norm(teacher)}`
const overlaps = (a: { weekday: number; startPeriod: number; endPeriod: number }, b: typeof a) =>
  a.weekday === b.weekday && !(a.endPeriod < b.startPeriod || b.endPeriod < a.startPeriod)

function bitsOf(text: string): number | null {
  const w = parseWeeks(text)
  return w.ok ? w.bits : null
}

function weeksList(bits: number): string {
  const out: number[] = []
  for (let w = 1; w <= 20; w++) if (bits & (1 << (w - 1))) out.push(w)
  return out.length > 6 ? `${out.slice(0, 6).join('、')} 等 ${out.length} 周` : out.join('、')
}

function aiValue(d: Draft, f: CheckField): string {
  const v = d.ai?.values
  if (!v) return ''
  return f === 'time' ? timeText(v) : v[f]
}

function sameAs(d: Draft, f: CheckField): boolean {
  const v = d.ai?.values
  if (!v) return false
  if (f === 'time') return v.weekday === d.weekday && v.startPeriod === d.startPeriod && v.endPeriod === d.endPeriod
  return sameField(f, d[f], v[f])
}

/** 一条草稿的全部标黄原因（含已解除的，界面上可以显示「已确认」） */
export function flagsOf(d: Draft, all: Draft[], ctx: ReviewContext): Flag[] {
  const flags: Flag[] = []
  const confirmed = isConfirmed(d)

  // —— 不合法：只能改 ——
  if (!d.name.trim()) flags.push({ kind: 'invalid', field: 'name', message: '课程名是空的', resolved: false, canConfirm: false })
  if (!(d.weekday >= 1 && d.weekday <= 7)) {
    flags.push({ kind: 'invalid', field: 'time', message: '星期几不对', resolved: false, canConfirm: false })
  }
  if (!(d.startPeriod >= 1 && d.endPeriod >= d.startPeriod && d.endPeriod <= ctx.periodCount)) {
    flags.push({
      kind: 'invalid',
      field: 'time',
      message:
        d.endPeriod > ctx.periodCount
          ? `排在第 ${d.endPeriod} 节，但节次设置里一天只有 ${ctx.periodCount} 节（去「设置 → 学期与节次」加节数，或改这条）`
          : '节次不对',
      resolved: false,
      canConfirm: false,
    })
  }

  // —— 周次解析失败 ——
  const w = parseWeeks(d.weeksText)
  if (!w.ok) {
    flags.push({
      kind: 'weeks_invalid',
      field: 'weeksText',
      message: d.weeksText.trim() ? `周次没看懂：${w.error}` : '没识别到周次，请填上（例如 1-16周）',
      resolved: false,
      canConfirm: false,
    })
  }

  // —— 置信度低 ——
  for (const f of FIELDS) {
    const c = d.conf[f]
    if (c === null || c >= CONF_THRESHOLD) continue
    const byAi = d.ai?.status === 'match' && sameAs(d, f)
    flags.push({
      kind: 'low_conf',
      field: f,
      message: `${FIELD_NAMES[f]}识别把握不大（${c.toFixed(2)}）${byAi ? '，AI 核验一致' : ''}`,
      resolved: confirmed || d.edited.includes(f) || byAi,
      canConfirm: true,
    })
  }

  // —— 重叠 ——
  const bits = w.ok ? w.bits : null
  if (bits !== null) {
    for (const o of all) {
      if (o.key === d.key || !overlaps(d, o)) continue
      const ob = bitsOf(o.weeksText)
      if (ob === null || (ob & bits) === 0) continue
      const same = courseKey(o.name, o.teacher) === courseKey(d.name, d.teacher)
      flags.push(
        same
          ? {
              kind: 'duplicate',
              other: o.key,
              message: `和另一条「${o.name}」重复了（${timeText(o)}，第 ${weeksList(ob & bits)} 周都有）：删掉一条或改开`,
              resolved: false,
              canConfirm: false,
            }
          : {
              kind: 'overlap',
              other: o.key,
              message: `和「${o.name}」同一时间（${timeText(o)}），第 ${weeksList(ob & bits)} 周都有课；多半是「单」「双」字漏认了`,
              resolved: confirmed,
              canConfirm: true,
            },
      )
    }
    for (const e of ctx.existing) {
      if (!overlaps(d, e) || (e.weeks & bits) === 0) continue
      const same = courseKey(e.name, e.teacher) === courseKey(d.name, d.teacher)
      if (same && e.weekday === d.weekday && e.startPeriod === d.startPeriod && e.endPeriod === d.endPeriod && e.weeks === bits) continue // 课表里已经有，保存时跳过
      flags.push(
        same
          ? {
              kind: 'duplicate',
              message: `课表里已经有「${e.name}」${timeText(e)}，周次和这条有重叠但不完全一样：改成一样（保存时跳过）或改开`,
              resolved: false,
              canConfirm: false,
            }
          : {
              kind: 'overlap',
              message: `和课表里已有的「${e.name}」同一时间（${timeText(e)}），第 ${weeksList(e.weeks & bits)} 周都有课`,
              resolved: confirmed,
              canConfirm: true,
            },
      )
    }
  }

  // —— AI 核验 ——
  if (d.ai?.status === 'match') {
    for (const f of [...FIELDS, 'time'] as CheckField[]) {
      if (sameAs(d, f)) continue
      flags.push({
        kind: 'ai_mismatch',
        field: f,
        ai: aiValue(d, f),
        message: `${FIELD_NAMES[f]}：AI 认的是「${aiValue(d, f) || '（空）'}」`,
        resolved: confirmed || d.edited.includes(f),
        canConfirm: true,
      })
    }
  } else if (d.ai?.status === 'ai_only') {
    flags.push({ kind: 'ai_only', message: '只有 AI 认出了这门课，本地识别没看到：对的话点确认，不对就删掉', resolved: confirmed, canConfirm: true })
  } else if (d.ai?.status === 'local_only') {
    flags.push({ kind: 'local_only', message: 'AI 核验时没看到这门课：确认原图上确实有', resolved: confirmed, canConfirm: true })
  }
  return flags
}

export interface ReviewState {
  flags: Record<string, Flag[]>
  /** 还有没解除的标黄的草稿 key（按核对顺序） */
  pending: string[]
  canSave: boolean
  /** 不能保存的原因（给保存按钮的提示） */
  blockers: string[]
}

/** 整个核对页的状态。warnings 是全局提示，acked = 用户点过「知道了」 */
export function reviewState(drafts: Draft[], ctx: ReviewContext, warnings: string[] = [], acked = true): ReviewState {
  const flags: Record<string, Flag[]> = {}
  const pending: string[] = []
  for (const d of drafts) {
    flags[d.key] = flagsOf(d, drafts, ctx)
    if (flags[d.key].some((f) => !f.resolved)) pending.push(d.key)
  }
  const blockers: string[] = []
  if (!drafts.length) blockers.push('一门课都没有')
  if (pending.length) blockers.push(`还有 ${pending.length} 条标黄的没确认或修改`)
  if (warnings.length && !acked) blockers.push('顶上的提示还没点「知道了」')
  return { flags, pending, canSave: blockers.length === 0, blockers }
}

/** 草稿 → 课程录入：按「课程名 + 教师」归成一门课，每条草稿是它的一个上课时段（顺序固定，同样的草稿每次结果一样） */
export function toCourseInputs(drafts: Draft[]): CourseInput[] {
  const byKey = new Map<string, CourseInput>()
  const sorted = [...drafts].sort((a, b) => a.weekday - b.weekday || a.startPeriod - b.startPeriod || a.key.localeCompare(b.key))
  for (const d of sorted) {
    const k = courseKey(d.name, d.teacher)
    let c = byKey.get(k)
    if (!c) {
      c = { name: d.name.trim(), teacher: d.teacher.trim(), slots: [] }
      byKey.set(k, c)
    }
    c.slots.push({
      weekday: d.weekday,
      startPeriod: d.startPeriod,
      endPeriod: d.endPeriod,
      weeksText: d.weeksText.trim(),
      room: d.room.trim(),
    })
  }
  return [...byKey.values()]
}

/** 用户改了一个字段：记下改过（改过的字段不再因为置信度标黄） */
export function editDraft<K extends Field | 'weekday' | 'startPeriod' | 'endPeriod'>(d: Draft, field: K, value: Draft[K]): Draft {
  const checkField: CheckField = field === 'weekday' || field === 'startPeriod' || field === 'endPeriod' ? 'time' : (field as Field)
  return { ...d, [field]: value, edited: d.edited.includes(checkField) ? d.edited : [...d.edited, checkField] }
}

/** 点「确认无误」 */
export function confirmDraft(d: Draft): Draft {
  return { ...d, confirmedSig: signature(d) }
}

/**
 * 「全部确认无误」：还黄着的草稿里，没解除的原因都能靠「确认无误」解除的，一次全部确认（用户 12-02 要的）。
 * 周次没看懂、重复、不合法这几种确认也没用，原样留着；`left` 是还要自己改的条数。
 */
export function confirmAll(drafts: Draft[], ctx: ReviewContext): { drafts: Draft[]; confirmed: number; left: number } {
  const s = reviewState(drafts, ctx)
  let confirmed = 0
  const out = drafts.map((d) => {
    if (!s.pending.includes(d.key)) return d
    if (!s.flags[d.key].filter((f) => !f.resolved).every((f) => f.canConfirm)) return d
    confirmed++
    return confirmDraft(d)
  })
  return { drafts: out, confirmed, left: reviewState(out, ctx).pending.length }
}

/** 还黄着、但能一键确认的条数（按钮上显示） */
export function confirmableCount(state: ReviewState): number {
  return state.pending.filter((k) => state.flags[k].filter((f) => !f.resolved).every((f) => f.canConfirm)).length
}
