/**
 * 从用户的话里找「时长」（SPEC-SC-5：没说耗时必须追问，不能编）。纯函数。
 *
 * 认得：40 分钟、40min、两个小时、2h、1.5 小时、一个半小时、半小时、一刻钟、三刻钟、1 小时 20 分钟、
 *       一两个小时 / 1-2 小时（范围）。不认：光一个「分」（像分数）、「半天」「一会儿」这类说不出分钟数的。
 * 每个时长是一个范围 [lo, hi]（分钟），说死的数 lo = hi。
 */

export interface Duration {
  lo: number
  hi: number
}

const DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 一串中文数字 → 数；「一两」「两三」这种相邻的两个数是范围，返回 [lo, hi] */
function cnNumber(s: string): [number, number] | null {
  if (/^[一二两三四五六七八九]{2}$/.test(s)) {
    const a = DIGIT[s[0]]
    const b = DIGIT[s[1]]
    if (b === a + 1) return [a, b]
  }
  let total = 0
  let cur = 0
  let seen = false
  for (const ch of s) {
    if (ch in DIGIT) {
      cur = DIGIT[ch]
      seen = true
    } else if (ch === '十') {
      total += (cur || 1) * 10
      cur = 0
      seen = true
    } else if (ch === '百') {
      total += (cur || 1) * 100
      cur = 0
      seen = true
    } else return null
  }
  if (!seen) return null
  const n = total + cur
  return [n, n]
}

/** 把中文数字换成阿拉伯数字（范围写成 a~b），方便后面统一用一个正则 */
export function normalizeNumbers(text: string): string {
  return text.replace(/[零〇一二两三四五六七八九十百]+/g, (m) => {
    const r = cnNumber(m)
    if (!r) return m
    return r[0] === r[1] ? String(r[0]) : `${r[0]}~${r[1]}`
  })
}

const NUM = String.raw`(\d+(?:\.\d+)?)`
const RANGE = String.raw`(?:\s*(?:~|-|－|—|到|至)\s*(\d+(?:\.\d+)?))?`
const HOUR = String.raw`(?:个\s*)?(半\s*)?(?:小时|钟头|个?钟(?![点头])|hours?\b|hrs?\b|h\b)`
const MIN = String.raw`(?:分钟|mins?\b|minutes?\b)`

const PATTERNS: { re: RegExp; read: (m: RegExpExecArray) => Duration }[] = [
  // 1 小时 20 分钟 / 1个半小时 / 1~2个小时 / 1.5h
  {
    re: new RegExp(String.raw`${NUM}${RANGE}\s*${HOUR}(?:\s*(?:零\s*)?(\d+)\s*(?:分钟|分|min))?`, 'iy'),
    read: (m) => {
      const half = m[3] ? 30 : 0
      const extra = m[4] ? Number(m[4]) : 0
      const lo = Math.round(Number(m[1]) * 60) + half + extra
      const hi = m[2] ? Math.round(Number(m[2]) * 60) + half + extra : lo
      return { lo, hi }
    },
  },
  // 40 分钟 / 30~40 分钟 / 45min
  {
    re: new RegExp(String.raw`${NUM}${RANGE}\s*${MIN}`, 'iy'),
    read: (m) => {
      const lo = Math.round(Number(m[1]))
      return { lo, hi: m[2] ? Math.round(Number(m[2])) : lo }
    },
  },
  // 1 刻钟、3 刻钟
  { re: /(\d+)\s*刻钟?/y, read: (m) => ({ lo: Number(m[1]) * 15, hi: Number(m[1]) * 15 }) },
  // 半小时、半个钟头
  { re: /半\s*(?:个\s*)?(?:小时|钟头|个钟)/y, read: () => ({ lo: 30, hi: 30 }) },
]

/** 找出一段话里的全部时长（从左到右，不重叠） */
export function parseDurations(text: string): Duration[] {
  if (typeof text !== 'string' || !text) return []
  const s = normalizeNumbers(text)
  const out: Duration[] = []
  let i = 0
  while (i < s.length) {
    // 数字只从开头匹配（不从「12」中间的「2」开始）
    if (/\d/.test(s[i]) && i > 0 && /[\d.]/.test(s[i - 1])) {
      i++
      continue
    }
    let hit = false
    for (const p of PATTERNS) {
      p.re.lastIndex = i
      const m = p.re.exec(s)
      if (m) {
        const d = p.read(m)
        if (d.lo > 0 && d.hi >= d.lo && d.hi <= 6000) out.push(d)
        i += m[0].length
        hit = true
        break
      }
    }
    if (!hit) i++
  }
  return out
}

/**
 * 预计耗时是不是用户说过的：等于某一个时长（范围内都算），或者等于几个说死的时长之和（「每段 40 分钟，三段」不算，那要模型自己乘——
 * 这种情况我们也接受 段数 × 时长，见 allowProduct）。
 */
export function estimateMatches(estimate: number, durations: readonly Duration[], text = ''): boolean {
  if (!Number.isInteger(estimate) || estimate <= 0) return false
  if (durations.some((d) => estimate >= d.lo && estimate <= d.hi)) return true
  const exact = durations.filter((d) => d.lo === d.hi)
  if (exact.length > 1 && exact.reduce((n, d) => n + d.lo, 0) === estimate) return true
  // 「分三次，每次 40 分钟」「每天半小时，一周 5 天」：时长 × 次数
  const counts = [...normalizeNumbers(text).matchAll(/(\d+)\s*(?:次|段|节|回|遍|天)/g)].map((m) => Number(m[1]))
  return exact.some((d) => counts.some((c) => c > 0 && c * d.lo === estimate))
}
