/** 草稿课程的创建和小工具 */
import type { ParsedCourse } from './fields'
import type { Box, Draft, DraftSource } from './types'

export function makeDraft(
  key: string,
  source: DraftSource,
  p: Pick<ParsedCourse, 'name' | 'teacher' | 'weeksText' | 'room'> & Partial<Pick<ParsedCourse, 'conf' | 'fixes'>>,
  at: { weekday: number; startPeriod: number; endPeriod: number; box: Box | null },
): Draft {
  return {
    key,
    source,
    box: at.box,
    weekday: at.weekday,
    startPeriod: at.startPeriod,
    endPeriod: at.endPeriod,
    name: p.name,
    teacher: p.teacher,
    weeksText: p.weeksText,
    room: p.room,
    conf: p.conf ?? { name: null, teacher: null, weeksText: null, room: null },
    fixes: p.fixes ?? [],
    edited: [],
    confirmedSig: null,
  }
}

/** 草稿按星期、节次、原来的顺序排（核对页、测试、确定性比较都用这个顺序） */
export function sortDrafts(drafts: Draft[]): Draft[] {
  return [...drafts].sort((a, b) => a.weekday - b.weekday || a.startPeriod - b.startPeriod || a.endPeriod - b.endPeriod)
}

/** 重新编号 d1、d2…（按排好的顺序），保证同一张图每次得到的 key 一样 */
export function renumber(drafts: Draft[]): Draft[] {
  return sortDrafts(drafts).map((d, i) => ({ ...d, key: `d${i + 1}` }))
}
