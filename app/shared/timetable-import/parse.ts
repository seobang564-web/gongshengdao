/**
 * 识别结果 → 草稿的总入口：有表格线走 grid.ts；单元格不够（识别服务给 method = cluster）或者有线但认不出表头，走坐标聚类。
 * 纯函数、确定性（SPEC-0-2）：同一份识别结果每次得到完全一样的草稿。
 */
import { fromCluster } from './cluster'
import { fromGrid } from './grid'
import type { ParseResult, Recognition, TextLine } from './types'

export function parseRecognition(rec: Recognition, periodCount: number): ParseResult {
  if (rec.method === 'grid') {
    const g = fromGrid(rec)
    if (g.method !== 'failed' && g.drafts.length) return g
    // 有线却没认出东西（比如只有外框和几条线）：把格子里的文字也当文字块，按坐标再试一次
    // 重认过的格子可能和别的格子框重叠，同一段字出现两次：位置差不多、字一样的只留一个
    const blocks: TextLine[] = []
    for (const b of [...rec.blocks, ...rec.cells.flatMap((c) => c.lines)]) {
      const dup = blocks.some(
        (x) => x.text === b.text && Math.abs(x.box[0] - b.box[0]) < 0.5 * b.box[3] && Math.abs(x.box[1] - b.box[1]) < 0.5 * b.box[3],
      )
      if (!dup) blocks.push(b)
    }
    const c = fromCluster({ ...rec, method: 'cluster', blocks, cards: [] }, periodCount)
    return c.method === 'failed' ? g : c
  }
  return fromCluster(rec, periodCount)
}
