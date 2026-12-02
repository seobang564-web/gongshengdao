/**
 * 坐标聚类兜底（开题 3.2、SPEC-TT-4）：网格检测失败（单元格 < 20，无边框或线太淡）时，只凭文字块的位置排出「星期 × 节次」。
 *
 *   列：认出星期的文字块（同一水平带里 ≥ 3 个）的横向中点 = 各列中心，相邻中心的中线 = 列边界。
 *   行：星期列左边、表头下面的节次文字块的纵向中点 = 各行中心，相邻中心的中线 = 行边界；
 *       一个节次文字写「1-2节」就把它那一行平分成两节。没有节次文字时按现在的节数把表格高度平分（并提示）。
 *   课程：有彩色卡片（App 截图）→ 一张卡片里的文字是一门（或两门）课，卡片上下边覆盖哪几节就是几节；
 *         没有卡片 → 同一列里上下挨着（间距不到一个行高）的文字归成一组，组覆盖哪几节就是几节。
 * 结果和有线课表进同一个核对页，带一条要用户点「知道了」的提示（节次范围是推出来的）。
 */
import { makeDraft, renumber } from './draft'
import { parseCell } from './fields'
import { centerOf, inside, mergeLines, periodLabel, weekdayOf } from './text'
import type { Box, Draft, ParseResult, Recognition, TextLine } from './types'

interface Band {
  period: number
  y0: number
  y1: number
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/** 找表头：同一水平带里星期数最多（≥ 3 个不同星期）的那一组文字块 */
function findHeader(blocks: TextLine[]): { day: number; block: TextLine }[] | null {
  const days = blocks.map((b) => ({ day: weekdayOf(b.text), block: b })).filter((x): x is { day: number; block: TextLine } => x.day !== null)
  let best: { day: number; block: TextLine }[] | null = null
  for (const seed of days) {
    const cy = centerOf(seed.block.box)[1]
    const h = seed.block.box[3]
    const band = days.filter((x) => Math.abs(centerOf(x.block.box)[1] - cy) < 0.8 * Math.max(h, x.block.box[3]))
    // 同一个星期出现两次（标题里也写了「周一」之类）：留靠左的那个
    const uniq = new Map<number, { day: number; block: TextLine }>()
    for (const x of band.sort((a, b) => a.block.box[0] - b.block.box[0])) if (!uniq.has(x.day)) uniq.set(x.day, x)
    const list = [...uniq.values()].sort((a, b) => a.block.box[0] - b.block.box[0])
    if (list.length >= 3 && (!best || list.length > best.length)) best = list
  }
  return best
}

export function fromCluster(rec: Recognition, periodCount: number): ParseResult {
  const warnings: string[] = []
  const blocks = rec.blocks
  const header = findHeader(blocks)
  if (!header) return { method: 'failed', drafts: [], warnings, failure: '没有表格线，也没认出表头的星期几', maxPeriod: 0 }

  // —— 列 ——
  const headerBottom = Math.max(...header.map((h) => h.block.box[1] + h.block.box[3]))
  const headerSet = new Set(header.map((h) => h.block))
  const known = header.map((h) => ({ day: h.day, x: centerOf(h.block.box)[0] }))
  // 一天的列宽：相邻两个已认出的星期之间的距离 ÷ 相差的天数
  const steps = known
    .slice(1)
    .map((k, i) => (k.x - known[i].x) / (k.day - known[i].day))
    .filter((s) => s > 0)
  const step = steps.length ? median(steps) : 200
  // 漏认的星期（单独一个「一」「二」很容易漏）：按列宽推出位置；那里有课、又不越过节次文字，就补上这一列
  const labelRight = Math.max(
    -Infinity,
    ...blocks
      .filter((b) => centerOf(b.box)[1] > headerBottom && centerOf(b.box)[0] < known[0].x - step / 2 && periodLabel(b.text))
      .map((b) => b.box[0] + b.box[2]),
  )
  let added = 0
  for (let d = 1; d <= 7; d++) {
    if (known.some((k) => k.day === d)) continue
    const near = [...known].sort((a, b) => Math.abs(a.day - d) - Math.abs(b.day - d))[0]
    const x = near.x + (d - near.day) * step
    if (x - step / 2 < labelRight - 0.1 * step || x + step / 2 > rec.image.width + 0.1 * step || x < 0) continue
    const hasText = blocks.some((b) => {
      const [cx, cy] = centerOf(b.box)
      return !headerSet.has(b) && cy > headerBottom && Math.abs(cx - x) < step / 2
    })
    if (!hasText) continue
    known.push({ day: d, x })
    added++
  }
  known.sort((a, b) => a.x - b.x)
  const centers = known.map((k) => k.x)
  const cols = known.map((k, i) => ({
    day: k.day,
    x0: i === 0 ? centers[0] - step / 2 : (centers[i - 1] + centers[i]) / 2,
    x1: i === centers.length - 1 ? centers[i] + step / 2 : (centers[i] + centers[i + 1]) / 2,
  }))
  if (added > 0) warnings.push(`表头里有 ${added} 列没认出是星期几，按左右的列推算的，请核对这几列的课`)
  const tableLeft = cols[0].x0

  // —— 行 ——
  const labels = blocks
    .filter((b) => !headerSet.has(b) && centerOf(b.box)[0] < tableLeft && centerOf(b.box)[1] > headerBottom)
    .map((b) => ({ b, lab: periodLabel(b.text) }))
    .filter((x): x is { b: TextLine; lab: [number, number] } => x.lab !== null)
    .sort((a, b) => a.b.box[1] - b.b.box[1])
  const labelSet = new Set(labels.map((l) => l.b))
  const content = blocks.filter((b) => {
    const [cx, cy] = centerOf(b.box)
    return !headerSet.has(b) && !labelSet.has(b) && cx >= tableLeft && cx < cols[cols.length - 1].x1 && cy > headerBottom
  })
  const bands: Band[] = []
  const points = labels.map((l) => ({ p: (l.lab[0] + l.lab[1]) / 2, y: centerOf(l.b.box)[1] }))
  const distinct = new Set(points.map((x) => x.p)).size
  if (distinct >= 2) {
    // 节次 → 纵向位置：认出来的节次直接用；漏认的（「第一节」被漏掉很常见）按认出的几个拟合一条直线推出来
    const n = points.length
    const mp = points.reduce((s, x) => s + x.p, 0) / n
    const my = points.reduce((s, x) => s + x.y, 0) / n
    const slope = points.reduce((s, x) => s + (x.p - mp) * (x.y - my), 0) / points.reduce((s, x) => s + (x.p - mp) ** 2, 0)
    const fit = (p: number) => my + slope * (p - mp)
    const exact = new Map<number, number>()
    for (const l of labels) if (l.lab[0] === l.lab[1]) exact.set(l.lab[0], centerOf(l.b.box)[1])
    const centerOfP = (p: number) => exact.get(p) ?? fit(p)
    // 最后一个节次文字下面如果还有课（文字中心落在下一节里），往下补节次
    const lowest = Math.max(0, ...content.map((b) => centerOf(b.box)[1]))
    let last = Math.max(...labels.map((l) => l.lab[1]))
    while (last < 14 && fit(last + 1) - slope / 2 < lowest) last++
    let first = 1
    while (first < last && fit(first) + slope / 2 < headerBottom) first++
    const missing = [...Array(last - first + 1).keys()].map((k) => k + first).filter((p) => !labels.some((l) => p >= l.lab[0] && p <= l.lab[1]))
    for (let p = first; p <= last; p++) {
      const c = centerOfP(p)
      const prev = p > first ? centerOfP(p - 1) : c - slope
      const next = p < last ? centerOfP(p + 1) : c + slope
      bands.push({ period: p, y0: Math.max(p === first ? headerBottom : -Infinity, (prev + c) / 2), y1: (c + next) / 2 })
    }
    if (missing.length) warnings.push(`第 ${missing.join('、')} 节没认出节次文字，按相邻的节次推的位置，请核对`)
  } else {
    const bottom = Math.max(headerBottom + 1, ...content.map((b) => b.box[1] + b.box[3]))
    const n = Math.max(1, periodCount)
    for (let k = 0; k < n; k++) {
      bands.push({ period: k + 1, y0: headerBottom + ((bottom - headerBottom) * k) / n, y1: headerBottom + ((bottom - headerBottom) * (k + 1)) / n })
    }
    warnings.push(`没认出节次，把表格高度平分成 ${n} 节算的，请核对每门课的节次`)
  }

  /** 一段竖直范围覆盖哪几节：和这一节的重叠超过这节高度的 25%；一节都不够就取中心所在的那节 */
  const periodsOf = (y0: number, y1: number): [number, number] | null => {
    const hit = bands.filter((b) => Math.min(y1, b.y1) - Math.max(y0, b.y0) > 0.25 * (b.y1 - b.y0)).map((b) => b.period)
    if (!hit.length) {
      const cy = (y0 + y1) / 2
      const b = bands.find((x) => cy >= x.y0 && cy < x.y1)
      if (!b) return null
      hit.push(b.period)
    }
    return [Math.min(...hit), Math.max(...hit)]
  }
  const dayOf = (x: number) => cols.find((c) => x >= c.x0 && x < c.x1)?.day ?? null

  const drafts: Draft[] = []
  let lost = 0
  const emit = (lines: TextLine[], box: Box) => {
    const day = dayOf(centerOf(box)[0])
    const ps = periodsOf(box[1], box[1] + box[3])
    if (day === null || !ps) {
      lost++
      return
    }
    for (const p of parseCell(lines)) {
      // 文字里写了「1-2节」就按它，比按位置推可靠
      const [s, e] = p.periods ?? ps
      drafts.push(makeDraft('', 'cluster', p, { weekday: p.weekday ?? day, startPeriod: s, endPeriod: e, box }))
    }
  }

  // —— 有卡片：一张卡片一组 ——
  const used = new Set<TextLine>()
  for (const card of rec.cards) {
    const [cx, cy] = centerOf(card)
    if (cx < tableLeft || cy < headerBottom) continue
    const inCard = content.filter((b) => inside(centerOf(b.box), card))
    if (!inCard.length) continue
    inCard.forEach((b) => used.add(b))
    emit(mergeLines(inCard), card)
  }

  // —— 其余文字：按列、按上下间距分组 ——
  const rest = content.filter((b) => !used.has(b))
  for (const col of cols) {
    const lines = mergeLines(rest.filter((b) => dayOf(centerOf(b.box)[0]) === col.day))
    if (!lines.length) continue
    const lh = median(lines.map((l) => l.box[3]))
    let group: TextLine[] = []
    const flush = () => {
      if (!group.length) return
      const x0 = Math.min(...group.map((l) => l.box[0]))
      const y0 = Math.min(...group.map((l) => l.box[1]))
      const x1 = Math.max(...group.map((l) => l.box[0] + l.box[2]))
      const y1 = Math.max(...group.map((l) => l.box[1] + l.box[3]))
      // 判断折行用的「格子」取这一列的宽度
      emit(group, [Math.min(x0, col.x0), y0, Math.max(x1, col.x1) - Math.min(x0, col.x0), y1 - y0])
      group = []
    }
    for (const l of lines) {
      const prev = group[group.length - 1]
      if (prev && l.box[1] - (prev.box[1] + prev.box[3]) > 0.9 * lh) flush()
      group.push(l)
    }
    flush()
  }

  warnings.unshift(
    rec.cards.length
      ? '这张课表没有表格线（彩色卡片），节次是按卡片的上下边推出来的，请逐条核对'
      : '这张课表没有表格线，节次范围是按文字的位置推出来的，请逐条核对（连堂课的节数尤其要看）',
  )
  if (lost > 0) warnings.push(`有 ${lost} 处文字落在「星期 × 节次」外面，没有导入`)
  if (!drafts.length) return { method: 'failed', drafts: [], warnings, failure: '认出了表头，但没拼出一门课', maxPeriod: 0 }
  return { method: 'cluster', drafts: renumber(drafts), warnings, maxPeriod: Math.max(...drafts.map((d) => d.endPeriod)) }
}
