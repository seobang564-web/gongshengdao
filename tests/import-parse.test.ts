/**
 * 识别结果 → 草稿（8 号分支）：表头、节次、合并单元格、坐标聚类兜底（SPEC-TT-4 的聚类部分）、确定性（SPEC-0-2）。
 * 用 tests/fixtures/timetable-import/ 里录好的识别结果（*.rec.json，识别服务对合成课表的真实输出），不需要 Python。
 * 另外用手搭的小识别结果测表头的各种写法。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseRecognition, scoreRows, type RecCell, type Recognition, type TextLine } from '@shared/timetable-import'
import { writeEvidence } from './helpers/evidence'

const FIX = join(__dirname, 'fixtures', 'timetable-import')
const load = <T>(name: string): T => JSON.parse(readFileSync(join(FIX, name), 'utf8'))

const results: Record<string, unknown> = {}

describe('录好的识别结果（合成课表）→ 草稿，和真值比', () => {
  it.each([
    ['grid', 'grid', 0.95],
    ['photo', 'grid', 0.95],
    ['borderless', 'cluster', 0.7],
    ['cards', 'cluster', 0.9],
  ] as const)('%s：走 %s，字段级准确率 ≥ %s', (name, method, min) => {
    const rec = load<Recognition>(`${name}.rec.json`)
    const truth = load<{ periods: number; courses: never[] }>(`${name}.truth.json`)
    const r = parseRecognition(rec, truth.periods)
    expect(r.method).toBe(method)
    const s = scoreRows(truth.courses, r.drafts)
    results[name] = { method: r.method, truth: s.truth, found: s.found, placed: s.placed, extra: s.extra, correct: s.correct, accuracy: Number(s.accuracy.toFixed(4)), warnings: r.warnings.length }
    expect(s.accuracy).toBeGreaterThanOrEqual(min)
    if (method === 'cluster') expect(r.warnings[0]).toMatch(/没有表格线/) // 聚类结果要用户点「知道了」
  })

  it('同一份识别结果解析两次，草稿完全一样（SPEC-0-2）', () => {
    for (const name of ['grid', 'photo', 'borderless', 'cards']) {
      const rec = load<Recognition>(`${name}.rec.json`)
      expect(JSON.stringify(parseRecognition(rec, 12))).toBe(JSON.stringify(parseRecognition(structuredClone(rec), 12)))
    }
    writeEvidence('parse_fixtures.json', results)
  })
})

// —— 手搭的小课表：行线 0..n，列线 0..m，每格 100×100 ——
function cell(row: [number, number], col: [number, number], ...texts: string[]): RecCell {
  const box: [number, number, number, number] = [col[0] * 100, row[0] * 100, (col[1] - col[0] + 1) * 100, (row[1] - row[0] + 1) * 100]
  const lines: TextLine[] = texts.map((text, i) => ({ text, conf: 0.99, box: [box[0] + 5, box[1] + 5 + i * 20, 80, 18] }))
  return { id: `r${row[0]}c${col[0]}`, box, row, col, lines }
}
function grid(rows: number, cols: number, cells: RecCell[]): Recognition {
  // 补满空格子（和识别服务一样，空格子也在 cells 里），凑够 20 格
  const taken = new Set<string>()
  for (const c of cells) for (let r = c.row[0]; r <= c.row[1]; r++) for (let k = c.col[0]; k <= c.col[1]; k++) taken.add(`${r},${k}`)
  const all = [...cells]
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) if (!taken.has(`${r},${k}`)) all.push(cell([r, r], [k, k]))
  return {
    version: 1,
    image: { file: null, width: cols * 100, height: rows * 100, photo: false, warped: false, srcWidth: cols * 100, srcHeight: rows * 100 },
    method: 'grid',
    grid: { rowLines: Array.from({ length: rows + 1 }, (_, i) => i * 100), colLines: Array.from({ length: cols + 1 }, (_, i) => i * 100), cellCount: all.length },
    cells: all,
    blocks: [],
    cards: [],
    warnings: [],
    timing: { preprocessMs: 0, gridMs: 0, ocrMs: 0 },
  }
}
const brief = (rec: Recognition, n = 12) =>
  parseRecognition(rec, n).drafts.map((d) => `${d.weekday} ${d.startPeriod}-${d.endPeriod} ${d.name}`)

describe('表头和节次（开题 3.2「确定行列含义」）', () => {
  it('金智教务：一门 4 节课在两个格子里各画一张卡片，文字写着 5-8 节 → 合成一条；课程名前的「本」去掉', () => {
    const card = (r: number, d: number, name: string, when: string) => cell([r, r], [d, d], `本${name}`, '[01]', '张三', `1-18周,星期${d},${when}`, '节,明德楼101')
    const rec = grid(5, 4, [
      cell([0, 0], [1, 1], '星期一'), cell([0, 0], [2, 2], '星期二'), cell([0, 0], [3, 3], '星期三'),
      cell([1, 1], [0, 0], '1-2节'), cell([2, 2], [0, 0], '3-4节'), cell([3, 3], [0, 0], '5-6节'), cell([4, 4], [0, 0], '7-8节'),
      card(1, 1, '高等代数', '1-2'), card(2, 2, '数据结构', '3-4'), card(3, 3, '形势与政策', '5-8'), card(4, 3, '形势与政策', '5-8'),
    ])
    const r = parseRecognition(rec, 12)
    expect(brief(rec)).toEqual(['1 1-2 高等代数', '2 3-4 数据结构', '3 5-8 形势与政策'])
    expect(r.drafts[2].box).toEqual([300, 300, 100, 200]) // 两张卡片的框合起来
  })

  it('合并单元格跨几行就是几节；「上午 / 下午」分组列跳过', () => {
    const rec = grid(5, 5, [
      cell([0, 0], [2, 2], '星期一'), cell([0, 0], [3, 3], '星期二'), cell([0, 0], [4, 4], '星期三'),
      cell([1, 2], [0, 0], '上午'), cell([3, 4], [0, 0], '下午'),
      cell([1, 1], [1, 1], '1'), cell([2, 2], [1, 1], '2'), cell([3, 3], [1, 1], '3'), cell([4, 4], [1, 1], '4'),
      cell([1, 2], [2, 2], '高等数学', '1-16周'),
      cell([3, 4], [4, 4], '线性代数', '1-8周'),
      cell([2, 3], [3, 3], '大学英语', '1-16周'),
    ])
    expect(brief(rec)).toEqual(['1 1-2 高等数学', '2 2-3 大学英语', '3 3-4 线性代数'])
  })

  it('周日排在最前面也按文字认，不按顺序', () => {
    const rec = grid(3, 5, [
      cell([0, 0], [1, 1], '周日'), cell([0, 0], [2, 2], '周一'), cell([0, 0], [3, 3], '周二'), cell([0, 0], [4, 4], '周三'),
      cell([1, 1], [0, 0], '第1节'), cell([2, 2], [0, 0], '第2节'),
      cell([1, 1], [1, 1], '礼拜天的课', '1-16周'), cell([2, 2], [3, 3], '周二的课', '1-16周'),
    ])
    expect(brief(rec)).toEqual(['2 2-2 周二的课', '7 1-1 礼拜天的课'])
  })

  it('一行写「1-2节」= 这一行是两节（大节课表）', () => {
    const rec = grid(4, 4, [
      cell([0, 0], [1, 1], 'Mon'), cell([0, 0], [2, 2], 'Tue'), cell([0, 0], [3, 3], 'Wed'),
      cell([1, 1], [0, 0], '1-2节'), cell([2, 2], [0, 0], '3-4节'), cell([3, 3], [0, 0], '5-6节'),
      cell([1, 1], [1, 1], '高等数学', '1-16周'), cell([2, 3], [2, 2], '实验课', '1-8周'),
    ])
    expect(brief(rec)).toEqual(['1 1-2 高等数学', '2 3-6 实验课'])
  })

  it('标题行在表头上面、节次带钟点', () => {
    const rec = grid(4, 5, [
      cell([0, 0], [0, 4], '2026-2027学年第一学期 个人课表'),
      cell([1, 1], [1, 1], '星期一'), cell([1, 1], [2, 2], '星期二'), cell([1, 1], [3, 3], '星期三'), cell([1, 1], [4, 4], '星期四'),
      cell([2, 2], [0, 0], '第一节', '08:00', '08:45'), cell([3, 3], [0, 0], '第二节', '08:50', '09:35'),
      cell([2, 3], [4, 4], '数据结构', '王五', '1-16周', 'A101'),
    ])
    expect(brief(rec)).toEqual(['4 1-2 数据结构'])
  })

  it('个别星期没认出来：按左右的列推，并提示', () => {
    const rec = grid(3, 5, [
      cell([0, 0], [2, 2], '二'), cell([0, 0], [3, 3], '三'), cell([0, 0], [4, 4], '四'),
      cell([1, 1], [0, 0], '1'), cell([2, 2], [0, 0], '2'),
      cell([1, 2], [1, 1], '漏了表头的周一的课', '1-16周'),
    ])
    const r = parseRecognition(rec, 12)
    expect(r.drafts.map((d) => d.weekday)).toEqual([1])
    expect(r.warnings.join()).toMatch(/没认出是星期几/)
  })

  it('完全没有星期表头：按从左到右周一、周二……并提示', () => {
    const rec = grid(4, 6, [
      cell([1, 1], [0, 0], '1'), cell([2, 2], [0, 0], '2'), cell([3, 3], [0, 0], '3'),
      cell([1, 2], [3, 3], '第三列的课', '1-16周'),
    ])
    const r = parseRecognition(rec, 12)
    expect(r.drafts.map((d) => `${d.weekday} ${d.startPeriod}-${d.endPeriod}`)).toEqual(['3 1-2'])
    expect(r.warnings.join()).toMatch(/没认出星期几/)
  })

  it('表格底下跨好几天的备注格不导入，并提示', () => {
    const rec = grid(4, 4, [
      cell([0, 0], [1, 1], '周一'), cell([0, 0], [2, 2], '周二'), cell([0, 0], [3, 3], '周三'),
      cell([1, 1], [0, 0], '1'), cell([2, 2], [0, 0], '2'),
      cell([1, 1], [1, 1], '高数', '1-16周'),
      cell([3, 3], [0, 3], '备注：体育课 1-16周 地点另行通知'),
    ])
    const r = parseRecognition(rec, 12)
    expect(r.drafts).toHaveLength(1)
    expect(r.warnings.join()).toMatch(/备注/)
  })
})

describe('坐标聚类兜底（SPEC-TT-4 的聚类部分）', () => {
  const block = (text: string, x: number, y: number, w = 60, h = 20): TextLine => ({ text, conf: 0.98, box: [x, y, w, h] })
  const base = (blocks: TextLine[], cards: [number, number, number, number][] = []): Recognition => ({
    version: 1,
    image: { file: null, width: 1000, height: 800, photo: false, warped: false, srcWidth: 1000, srcHeight: 800 },
    method: 'cluster',
    grid: { rowLines: [], colLines: [], cellCount: 3 },
    cells: [],
    blocks,
    cards,
    warnings: [],
    timing: { preprocessMs: 0, gridMs: 0, ocrMs: 0 },
  })
  const header = [block('周一', 200, 20), block('周二', 400, 20), block('周三', 600, 20), block('周四', 800, 20)]
  const labels = [1, 2, 3, 4].map((p) => block(String(p), 40, 100 + (p - 1) * 100))

  it('按表头横向中点分列、节次纵向中点分行；同一列挨着的文字是一门课', () => {
    const rec = base([
      ...header, ...labels,
      // 周二 1-2 节：文字在第 1、2 节的分界线（y = 160）上下居中
      block('高等数学', 400, 125), block('1-16周', 400, 150), block('A101', 400, 175),
      // 周四第 4 节
      block('体育', 800, 395), block('1-16周', 800, 420),
    ])
    const r = parseRecognition(rec, 12)
    expect(r.method).toBe('cluster')
    expect(r.drafts.map((d) => `${d.weekday} ${d.startPeriod}-${d.endPeriod} ${d.name} ${d.room}`)).toEqual(['2 1-2 高等数学 A101', '4 4-4 体育 '])
    expect(r.warnings[0]).toMatch(/没有表格线/)
  })

  it('有彩色卡片：卡片上下边覆盖哪几节就是几节', () => {
    const rec = base(
      [...header, ...labels, block('离散数学', 600, 120), block('@E109', 600, 150), block('1-16周', 600, 180)],
      [[560, 55, 160, 290]], // 周三，从第 1 节上沿到第 3 节下沿
    )
    const r = parseRecognition(rec, 12)
    expect(r.drafts.map((d) => `${d.weekday} ${d.startPeriod}-${d.endPeriod} ${d.name} ${d.room}`)).toEqual(['3 1-3 离散数学 E109'])
  })

  it('没有节次文字：按节数平分表格高度，并提示', () => {
    const rec = base([...header, block('高数', 200, 100), block('1-16周', 200, 125)])
    const r = parseRecognition(rec, 10)
    expect(r.drafts).toHaveLength(1)
    expect(r.warnings.join()).toMatch(/平分/)
  })

  it('连表头都没有：失败，核对页显示「没认出来」', () => {
    const r = parseRecognition(base([block('高数', 200, 100), block('1-16周', 200, 125)]), 10)
    expect(r.method).toBe('failed')
    expect(r.failure).toMatch(/星期/)
  })
})
