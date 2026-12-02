/**
 * 块和占用的冲突（6 号分支）：一段还没做的块，和它那天的课程、作息固定项、临时活动（含各自的缓冲）重叠，就是冲突。
 * 冲突不存库，每次算：待办卡标红、重排确认方案里的「原安排和谁冲突」都用它。
 * 正常重排出来的块不会冲突；冲突只出现在「暂不调整」钉住的块和已经开始的块上。
 */
import { dayBusy, spanText } from './free'
import type { PlanInput } from './types'
import type { DateStr } from '../timetable'

export interface BlockConflict {
  blockId: number
  taskId: number
  date: DateStr
  startMin: number
  endMin: number
  /** 和谁冲突：「班会 19:30–20:00」；只碰到缓冲时是「班会后缓冲」 */
  with: string
}

/**
 * input.days 里每天的块（planned、已经有 id、还没过结束时间）和占用的重叠。
 * 过了结束时间还没勾的（等待反馈）不算：那段时间已经过去了。
 */
export function findConflicts(input: Pick<PlanInput, 'now' | 'config' | 'routine' | 'days' | 'blocks'>): BlockConflict[] {
  const { now } = input
  const out: BlockConflict[] = []
  for (const day of input.days) {
    const busy = dayBusy(day, input.routine, input.config)
    for (const b of input.blocks) {
      if (b.date !== day.date || b.status !== 'planned' || b.id === null) continue
      if (b.date < now.date || (b.date === now.date && b.endMin <= now.minute)) continue
      const hit = busy.filter((p) => p.startMin < b.endMin && p.endMin > b.startMin)
      if (!hit.length) continue
      const main = hit.find((p) => p.kind !== 'buffer') ?? hit[0]
      out.push({
        blockId: b.id,
        taskId: b.taskId,
        date: b.date,
        startMin: b.startMin,
        endMin: b.endMin,
        with: main.kind === 'buffer' ? main.label : `${main.label} ${spanText([main.startMin, main.endMin])}`,
      })
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.startMin - b.startMin || a.blockId - b.blockId)
}
