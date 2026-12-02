/**
 * 文字层面的小工具：统一写法、认星期、认节次、教室字符纠正、文字块合并成行。
 */
import type { Box, TextLine } from './types'

/** 全角转半角、去掉首尾空白、多个空白并成一个；数字之间的各种横线（OCR 常把 - 认成「一」）统一成 - */
export function clean(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[　\s]+/g, ' ')
    .replace(/[–—―‐‑‒−]/g, '-')
    .replace(/(\d)\s*[一~～至]\s*(?=\d)/g, '$1-')
    .trim()
}

/** 比较用的写法：clean 之后去掉全部空白、统一大小写 */
export function norm(text: string): string {
  return clean(text).replace(/\s+/g, '').toLowerCase()
}

const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const DAY_CHAR: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7, 七: 7 }
const DAY_EN: [RegExp, number][] = [
  [/^mon(day)?\b/i, 1],
  [/^tue(s|sday)?\b/i, 2],
  [/^wed(nesday)?\b/i, 3],
  [/^thu(r|rs|rsday)?\b/i, 4],
  [/^fri(day)?\b/i, 5],
  [/^sat(urday)?\b/i, 6],
  [/^sun(day)?\b/i, 7],
]

/** 表头文字 → 星期几（1–7）；不是星期返回 null。「周一」「星期一」「礼拜一」「一」「Mon」都认，后面带日期也认 */
export function weekdayOf(text: string): number | null {
  const s = clean(text).replace(/\s+/g, '')
  if (!s) return null
  const m = /(?:星期|周|礼拜)([一二三四五六日天七])/.exec(s)
  if (m && s.length <= 12) return DAY_CHAR[m[1]]
  if (s.length === 1 && DAY_CHAR[s] !== undefined && s !== '七' && s !== '天') return DAY_CHAR[s]
  for (const [re, d] of DAY_EN) if (re.test(s)) return d
  return null
}

/** 中文数字串 → 数字列表：「一二」→ [1, 2]，「十一十二」→ [11, 12]，「九十」→ [9, 10] */
function cnNumbers(s: string): number[] {
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '十') {
      const n = CN_DIGIT[s[i + 1]]
      if (n !== undefined && !(s[i + 2] === '十')) {
        out.push(10 + n)
        i++
      } else out.push(10)
    } else if (CN_DIGIT[c] !== undefined) out.push(CN_DIGIT[c])
  }
  return out
}

/**
 * 节次列的文字 → [起, 止] 节；不是节次返回 null。
 * 认得：1 · 第1节 · 1-2节 · 第1、2节 · 第一节 · 一二节 · 第十一节；带钟点（08:00-08:45）、上午 / 下午字样也认。
 */
export function periodLabel(text: string, max = 14): [number, number] | null {
  let s = clean(text)
    .replace(/\d{1,2}\s*[:：]\s*\d{2}(\s*-\s*\d{1,2}\s*[:：]\s*\d{2})?/g, ' ')
    .replace(/上午|下午|中午|晚上|早上|晚间/g, ' ')
    .replace(/\s+/g, '')
  if (!s) return null
  let nums: number[] = []
  const arabic = s.match(/\d{1,2}/g)
  if (arabic) {
    // 阿拉伯数字：剩下的字只能是「第 节 大节 - , 、」这些
    if (s.replace(/\d{1,2}|第|大|小|节|[-,、~]/g, '') !== '') return null
    nums = arabic.map(Number)
  } else {
    if (!s.includes('节')) return null // 中文数字必须带「节」，不然「上午」「一」这类会混进来
    if (s.replace(/[一二三四五六七八九十]|第|大|小|节|[-,、~]/g, '') !== '') return null
    nums = cnNumbers(s)
  }
  if (nums.length === 0) return null
  const a = Math.min(...nums)
  const b = Math.max(...nums)
  if (a < 1 || b > max) return null
  return [a, b]
}

/**
 * 教室里的字符纠正（开题 3.8 难点三）：含真数字的「数字 / O o / l I |」连续串里，O o → 0，l I | → 1。
 * A1O1 → A101，B2l3 → B213；Lab、Office 这种没有真数字的不动。返回纠正后的文字和改了没有。
 */
export function fixDigits(text: string): { text: string; fixed: boolean } {
  let fixed = false
  const out = text.replace(/[0-9OoIl|]{2,}/g, (run) => {
    if (!/\d/.test(run)) return run
    // 串的开头是字母、后面跟着真数字，像楼号（O 栋、I 区）的极少，按数字处理
    const r = run.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
    if (r !== run) fixed = true
    return r
  })
  return { text: out, fixed }
}

export function centerOf(b: Box): [number, number] {
  return [b[0] + b[2] / 2, b[1] + b[3] / 2]
}

export function inside(pt: [number, number], b: Box): boolean {
  return pt[0] >= b[0] && pt[0] < b[0] + b[2] && pt[1] >= b[1] && pt[1] < b[1] + b[3]
}

export function unionBox(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b[0]))
  const y0 = Math.min(...boxes.map((b) => b[1]))
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2]))
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]))
  return [x0, y0, x1 - x0, y1 - y0]
}

/**
 * 文字块合并成行（和识别服务 recognize.py 的 merge_lines 同一套规则，聚类兜底时在这边做）：
 * 竖直重叠超过矮的那个一半算同一行；行内按 x 排，间隔大于 0.8 个字高加空格；置信度按字数加权平均。
 */
export function mergeLines(blocks: TextLine[]): TextLine[] {
  const rows: { y0: number; y1: number; items: TextLine[] }[] = []
  const sorted = [...blocks].sort((a, b) => a.box[1] + a.box[3] / 2 - (b.box[1] + b.box[3] / 2) || a.box[0] - b.box[0])
  for (const b of sorted) {
    const [, y, , h] = b.box
    const row = rows.find((r) => Math.min(r.y1, y + h) - Math.max(r.y0, y) > 0.5 * Math.min(h, r.y1 - r.y0))
    if (row) {
      row.items.push(b)
      row.y0 = Math.min(row.y0, y)
      row.y1 = Math.max(row.y1, y + h)
    } else rows.push({ y0: y, y1: y + h, items: [b] })
  }
  return rows
    .sort((a, b) => a.y0 - b.y0)
    .map((row) => {
      const items = row.items.sort((a, b) => a.box[0] - b.box[0])
      let text = ''
      items.forEach((b, i) => {
        if (i > 0) {
          const prev = items[i - 1]
          const gap = b.box[0] - (prev.box[0] + prev.box[2])
          if (gap > 0.8 * Math.max(b.box[3], prev.box[3])) text += ' '
        }
        text += b.text
      })
      const n = items.reduce((s, b) => s + b.text.length, 0) || 1
      const conf = items.reduce((s, b) => s + b.conf * b.text.length, 0) / n
      return { text, conf: Math.round(conf * 10000) / 10000, box: unionBox(items.map((b) => b.box)) }
    })
}
