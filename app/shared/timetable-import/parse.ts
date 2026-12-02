/**
 * 识别结果 → 草稿的总入口：有表格线走 grid.ts；单元格不够（识别服务给 method = cluster）或者有线但认不出表头，走坐标聚类。
 * 纯函数、确定性（SPEC-0-2）：同一份识别结果每次得到完全一样的草稿。
 */
import { fromCluster } from './cluster'
import { renumber } from './draft'
import { stripMarkers } from './fields'
import { fromGrid } from './grid'
import { unionBox } from './text'
import type { Draft, ParseResult, Recognition, TextLine } from './types'

/**
 * 整张表的收尾：去掉课程名前的标记字（「本」），合并完全一样的草稿——
 * 金智教务把「5-8节」的课在 5-6、7-8 两个格子里各画一张卡片，文字里写着 5-8 节，两条按文字定节次以后一模一样。
 */
export function tidy(r: ParseResult): ParseResult {
  if (!r.drafts.length) return r
  const out: Draft[] = []
  const seen = new Map<string, number>()
  for (const d of stripMarkers(r.drafts)) {
    const k = JSON.stringify([d.weekday, d.startPeriod, d.endPeriod, d.name, d.teacher, d.weeksText, d.room])
    const i = seen.get(k)
    if (i === undefined) {
      seen.set(k, out.length)
      out.push(d)
      continue
    }
    const a = out[i]
    out[i] = { ...a, box: a.box && d.box ? unionBox([a.box, d.box]) : (a.box ?? d.box) }
  }
  return out.length === r.drafts.length && out.every((d, i) => d === r.drafts[i]) ? r : { ...r, drafts: renumber(out) }
}

export function parseRecognition(rec: Recognition, periodCount: number): ParseResult {
  return tidy(parseRaw(rec, periodCount))
}

function parseRaw(rec: Recognition, periodCount: number): ParseResult {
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
