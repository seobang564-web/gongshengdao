/**
 * AI 核验（用户 12-02 定：本地识别为主 → AI 核验 → 用户同意或微调）：本地草稿和 AI 的结果逐条、逐字段对比。
 *
 * 配对用 score.ts 的 pairRows（同一天、节次有重叠，节次完全一样优先，再看课程名像不像）。
 *   配上的   → ai.status = 'match'，ai.values 记 AI 的说法；不一样的字段由 review.ts 标黄「AI 核验不一致」，
 *              本地置信度低但 AI 一致的字段不再因为置信度标黄。
 *   本地有、AI 没有 → 'local_only'（标黄，确认才保留）
 *   AI 有、本地没有 → 作为新草稿加进来，'ai_only'（标黄，确认才保留）
 * 不改本地草稿的内容，只加标记；用户点「采用 AI」才改成 AI 的说法（= 编辑这个字段）。
 */
import { makeDraft, sortDrafts } from './draft'
import { pairRows } from './score'
import type { Draft } from './types'
import type { VlmCourse } from './vlm'

export function crossCheck(local: Draft[], ai: VlmCourse[]): Draft[] {
  const pairs = pairRows(local, ai)
  const usedAi = new Set(pairs.values())
  const out: Draft[] = local.map((d, i) => {
    const j = pairs.get(i)
    if (j === undefined) return { ...d, ai: { status: 'local_only' } }
    const a = ai[j]
    return {
      ...d,
      ai: {
        status: 'match',
        values: {
          name: a.name,
          teacher: a.teacher,
          weeksText: a.weeksText,
          room: a.room,
          weekday: a.weekday,
          startPeriod: a.startPeriod,
          endPeriod: a.endPeriod,
        },
      },
    }
  })
  let n = Math.max(0, ...local.map((d) => Number(d.key.replace(/\D/g, '')) || 0))
  ai.forEach((a, j) => {
    if (usedAi.has(j)) return
    const d = makeDraft(`d${++n}`, 'vlm', a, { weekday: a.weekday, startPeriod: a.startPeriod, endPeriod: a.endPeriod, box: null })
    out.push({ ...d, ai: { status: 'ai_only' } })
  })
  return sortDrafts(out)
}

/** 采用 AI 对某个字段的说法 */
export function adoptAi(d: Draft, field: 'name' | 'teacher' | 'weeksText' | 'room' | 'time'): Draft {
  const v = d.ai?.values
  if (!v) return d
  const edited = d.edited.includes(field) ? d.edited : [...d.edited, field]
  if (field === 'time') return { ...d, weekday: v.weekday, startPeriod: v.startPeriod, endPeriod: v.endPeriod, edited }
  return { ...d, [field]: v[field], edited }
}
