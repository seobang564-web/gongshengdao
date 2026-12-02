/**
 * 有表格线的课表：识别服务切好的格子 → 认表头（开题 3.2「确定行列含义」）→ 每个课程格走字段解析 → 草稿。
 *
 * 表头
 *   星期：前 4 行里，第一个有 ≥ 3 个不同星期的行就是表头；每列按文字认星期几（周日在最前也对）。
 *   节次：星期列左边的列里，能认出 ≥ 2 个节次的那列是节次列；认不出节次的列（上午 / 下午 / 晚上）是分组列，跳过。
 *         节次格写「1-2节」、自己只占一行 → 这一行代表 2 节；一个节次格跨 2 行、写「1-2节」→ 每行 1 节。
 *   认不出时按顺序假定，并给一条要用户点「知道了」的全局提示。
 * 课程格：行跨度对应的节次取并集；跨了好几天的格子（多半是表格底下的备注）不导入，给提示。
 */
import { makeDraft, renumber } from './draft'
import { parseCell } from './fields'
import { periodLabel, weekdayOf } from './text'
import type { Draft, ParseResult, RecCell, Recognition } from './types'

const textOf = (c: RecCell) => c.lines.map((l) => l.text).join(' ')
const covers = (c: RecCell, col: number) => c.col[0] <= col && col <= c.col[1]

export function fromGrid(rec: Recognition): ParseResult {
  const warnings: string[] = []
  const nRows = rec.grid.rowLines.length - 1
  const cells = rec.cells

  // —— 星期列 ——
  let headerRow = -1
  const colDay = new Map<number, number>()
  for (let r = 0; r < Math.min(4, nRows); r++) {
    const found = new Map<number, number>()
    for (const c of cells) {
      if (c.row[0] !== r) continue
      const d = weekdayOf(textOf(c))
      if (d !== null) for (let k = c.col[0]; k <= c.col[1]; k++) found.set(k, d)
    }
    if (new Set(found.values()).size >= 3) {
      headerRow = r
      for (const [k, d] of found) colDay.set(k, d)
      break
    }
  }

  // —— 节次列：先找出每一列能认出几个节次 ——
  const firstDayCol = colDay.size ? Math.min(...colDay.keys()) : Infinity
  const labelHits = new Map<number, number>()
  for (const c of cells) {
    if (c.row[0] <= headerRow || c.col[0] !== c.col[1] || c.col[0] >= firstDayCol) continue
    if (periodLabel(textOf(c))) labelHits.set(c.col[0], (labelHits.get(c.col[0]) ?? 0) + 1)
  }
  let periodCol = -1
  for (const [k, n] of labelHits) if (n >= 2 && (periodCol < 0 || n > (labelHits.get(periodCol) ?? 0))) periodCol = k

  if (headerRow < 0) {
    // 没认出星期：最左边的节次列（或第 0 列）之后的列按顺序当周一、周二……
    headerRow = 0
    const start = periodCol >= 0 ? periodCol + 1 : 1
    const nCols = rec.grid.colLines.length - 1
    const days = nCols - start
    if (days < 1 || days > 7) {
      return { method: 'failed', drafts: [], warnings, failure: '表头里没认出星期几', maxPeriod: 0 }
    }
    for (let k = start; k < nCols; k++) colDay.set(k, k - start + 1)
    warnings.push('表头里没认出星期几，按从左到右「周一、周二……」算的，请核对每门课是星期几')
  } else {
    // 个别星期没认出来（单独一个「一」字很容易漏）：节次列右边、没认出星期、但有课的列，按左右已认出的列推
    const nCols = rec.grid.colLines.length - 1
    const used = new Set(colDay.values())
    let filled = 0
    for (let c = periodCol + 1; c < nCols; c++) {
      if (colDay.has(c) || c < 0) continue
      if (!cells.some((x) => x.col[0] === c && x.col[1] === c && x.row[0] > headerRow && x.lines.length)) continue
      const known = [...colDay.keys()].sort((a, b) => Math.abs(a - c) - Math.abs(b - c) || a - b)[0]
      const d = colDay.get(known)! + (c - known)
      if (d < 1 || d > 7 || used.has(d)) continue
      colDay.set(c, d)
      used.add(d)
      filled++
    }
    if (filled > 0) warnings.push(`表头里有 ${filled} 列没认出是星期几，按左右的列推算的，请核对这几列的课`)
  }

  // —— 每一行是第几节 ——
  const rowPeriods = new Map<number, [number, number]>()
  if (periodCol >= 0) {
    for (const c of cells) {
      if (c.row[0] <= headerRow || !covers(c, periodCol) || c.col[0] !== c.col[1]) continue
      const lab = periodLabel(textOf(c))
      if (!lab) continue
      const n = c.row[1] - c.row[0] + 1
      if (n === lab[1] - lab[0] + 1) for (let i = 0; i < n; i++) rowPeriods.set(c.row[0] + i, [lab[0] + i, lab[0] + i])
      else for (let r = c.row[0]; r <= c.row[1]; r++) rowPeriods.set(r, lab)
    }
  }
  // 表头下面到最后一个课程格之间，没标节次的行：按上一行往下推
  const lastRow = Math.max(headerRow, ...cells.filter((c) => c.lines.length && colDay.has(c.col[0])).map((c) => c.row[1]))
  let guessed = 0
  let prevEnd = 0
  for (let r = headerRow + 1; r <= lastRow; r++) {
    const p = rowPeriods.get(r)
    if (p) {
      prevEnd = p[1]
      continue
    }
    if (periodCol >= 0 && rowPeriods.size > 0 && r > Math.max(...rowPeriods.keys())) break // 节次列结束以后的行（备注）
    rowPeriods.set(r, [prevEnd + 1, prevEnd + 1])
    prevEnd++
    guessed++
  }
  if (periodCol < 0) warnings.push('没认出节次列，按从上到下第 1、2、3……节算的，请核对节次')
  else if (guessed > 0) warnings.push(`有 ${guessed} 行没认出是第几节，按上一行往下推的，请核对这几行的课`)

  // —— 课程格 ——
  const drafts: Draft[] = []
  let notes = 0
  for (const c of cells) {
    if (c.row[0] <= headerRow || !c.lines.length) continue
    const days = new Set<number>()
    for (let k = c.col[0]; k <= c.col[1]; k++) if (colDay.has(k)) days.add(colDay.get(k)!)
    if (days.size === 0) continue // 节次列、分组列
    if (days.size !== 1 || !colDay.has(c.col[0])) {
      notes++
      continue
    }
    const periods: number[] = []
    let unknown = false
    for (let r = c.row[0]; r <= c.row[1]; r++) {
      const p = rowPeriods.get(r)
      if (!p) unknown = true
      else periods.push(p[0], p[1])
    }
    if (unknown || !periods.length) {
      notes++
      continue
    }
    const weekday = [...days][0]
    for (const p of parseCell(c.lines)) {
      // 格子里写了「1-2节」就按它（行线认错、合并格子没切开时也对）
      const [s, e] = p.periods ?? [Math.min(...periods), Math.max(...periods)]
      drafts.push(makeDraft('', 'grid', p, { weekday: p.weekday ?? weekday, startPeriod: s, endPeriod: e, box: c.box }))
    }
  }
  if (notes > 0) warnings.push(`有 ${notes} 个格子不在「星期 × 节次」里（多半是表格底下的备注），没有导入`)
  const maxPeriod = Math.max(0, ...drafts.map((d) => d.endPeriod))
  return { method: 'grid', drafts: renumber(drafts), warnings, maxPeriod }
}
