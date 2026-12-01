/**
 * 区间运算：[开始, 结束)，单位分钟。空区间（开始 ≥ 结束）一律丢掉。
 * 所有函数都返回新数组、按开始时间排好、互不重叠。
 */
import type { Span } from './types'

/** 排序并合并重叠或首尾相接的区间 */
export function union(spans: readonly Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const out: Span[] = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** from 减去 cut */
export function subtract(from: readonly Span[], cut: readonly Span[]): Span[] {
  const holes = union(cut)
  const out: Span[] = []
  for (const [a0, b] of union(from)) {
    let a = a0
    for (const [c, d] of holes) {
      if (d <= a) continue
      if (c >= b) break
      if (c > a) out.push([a, c])
      a = Math.max(a, d)
      if (a >= b) break
    }
    if (a < b) out.push([a, b])
  }
  return out
}

/** 裁到 [lo, hi) 里 */
export function clip(spans: readonly Span[], lo: number, hi: number): Span[] {
  const out: Span[] = []
  for (const [a, b] of spans) {
    const s = Math.max(a, lo)
    const e = Math.min(b, hi)
    if (e > s) out.push([s, e])
  }
  return out
}

/** 两组区间的交集 */
export function intersect(a: readonly Span[], b: readonly Span[]): Span[] {
  const out: Span[] = []
  for (const s of union(a)) out.push(...clip(union(b), s[0], s[1]))
  return union(out)
}

/** 总长度 */
export function total(spans: readonly Span[]): number {
  return spans.reduce((n, [a, b]) => n + Math.max(0, b - a), 0)
}
