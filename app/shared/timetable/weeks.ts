/**
 * 周次：课表上的写法 ⇄ 20 位位图（开题报告 3.3，SPEC-TT-3）。
 *
 * 位图约定：第 n 周上课 ⇔ 第 n−1 位是 1（第 1 周是最低位）。查第 w 周有没有课就是一次按位与。
 *
 * 认得的写法（先统一成半角再解析）
 *   1-16周 · 1~16周 · 1至16周 · 第1-16周 · 1-16       连续区间
 *   1-15周(单) · 1-15(单)周 · 1-15单周 · 单1-15周       区间里只取奇数周；双同理
 *   1-8,10-16周 · 1-8周,10-16周 · 1-8、10-16周         多个区间，取并集
 *   第3周 · 3周 · 3                                     只上一周
 *   单周 · 双周                                         没写区间：整个学期（1–20 周）的奇数 / 偶数周
 *   {第1-15周|单周}                                     正方教务的写法
 *
 * 单双标记管到哪：「周」和「(单)」一样可以是几段共用的后缀。
 *   前面各段都没写「周」（1-7,9-15周(单)）：最后的单 / 双作用于整串 → 1,3,…,15
 *   前面各段自己写了「周」（1-8周,10-16周(单)）：单 / 双只管它所在的那一段 → 1–8 和 11,13,15
 *
 * 不认的一律报错，不猜：区间倒着写、超出 1–20 周、同一段里又单又双、带「节」字、算下来一周都没有。
 * 报错会让核对页把这一格标黄（SPEC-TT-5），手动录入页不让保存。
 *
 * 这个文件页面和主进程共用，不引用 Node 或 electron。
 */

/** 位图有几位：一个学期最多 20 周 */
export const TERM_WEEKS = 20
/** 20 位全是 1 */
export const ALL_WEEKS = (1 << TERM_WEEKS) - 1

export type WeeksResult =
  | {
      ok: true
      /** 位图 */
      bits: number
      /** 上课的周，从小到大 */
      weeks: number[]
      /** 规范写法（formatWeeks(bits)），存库和显示用 */
      normalized: string
    }
  | { ok: false; error: string }

/** 第 week 周在不在位图里；周次超出 1–20 一律算不在 */
export function hasWeek(bits: number, week: number): boolean {
  if (!Number.isInteger(week) || week < 1 || week > TERM_WEEKS) return false
  return (bits & (1 << (week - 1))) !== 0
}

/** 位图 → 上课周列表 */
export function weeksOf(bits: number): number[] {
  const list: number[] = []
  for (let w = 1; w <= TERM_WEEKS; w++) if (hasWeek(bits, w)) list.push(w)
  return list
}

/** 上课周列表 → 位图（超出 1–20 的周次报错） */
export function bitsOf(weeks: Iterable<number>): number {
  let bits = 0
  for (const w of weeks) {
    if (!Number.isInteger(w) || w < 1 || w > TERM_WEEKS) throw new RangeError(`周次 ${w} 不在 1–${TERM_WEEKS} 之间`)
    bits |= 1 << (w - 1)
  }
  return bits
}

/** 位图是不是一个合法的「上课周」：1 到 2^20−1 的整数 */
export function isValidWeeksBits(bits: unknown): bits is number {
  return typeof bits === 'number' && Number.isInteger(bits) && bits >= 1 && bits <= ALL_WEEKS
}

type Parity = 'odd' | 'even' | null

/** 统一写法：全角转半角、各种连接号换成 -、各种分隔号换成 ,、去掉空白和括号外壳 */
function normalize(text: string): string {
  return (
    text
      .normalize('NFKC')
      .replace(/\s+/g, '')
      // 连接号：~ 至 到 和各种横线（NFKC 不会把 — – 这些转成 -）
      .replace(/[~～〜至到—–―‐‑‒−-]/g, '-')
      // 分隔号
      .replace(/[、;；]/g, ',')
      // 外壳：{第1-15周|单周}、[1-16周]、【…】
      .replace(/[{}[\]【】]/g, '')
      .replace(/第/g, '')
      // 正方教务里「|」把区间和单双隔开：1-15周|单周 → 1-15周单周
      .replace(/\|/g, '')
  )
}

interface Segment {
  from: number
  to: number
  parity: Parity
  /** 这一段自己写了「周」字 */
  hasZhou: boolean
}

const RANGE = /^(\d{1,2})(?:-(\d{1,2}))?$/

function parseSegment(raw: string): Segment | string {
  if (raw === '') return '有一段是空的（多了一个逗号？）'
  if (raw.includes('节')) return `「${raw}」里有「节」字，像是节次不是周次`
  const odd = (raw.match(/单/g) ?? []).length
  const even = (raw.match(/双/g) ?? []).length
  if (odd > 0 && even > 0) return `「${raw}」里同时有单和双，分不清是哪种`
  const parity: Parity = odd > 0 ? 'odd' : even > 0 ? 'even' : null
  const hasZhou = raw.includes('周')
  const core = raw.replace(/[单双周()]/g, '')
  if (core === '') {
    // 只写了「单周」「双周」：整个学期
    if (parity === null) return `「${raw}」里没有周次`
    return { from: 1, to: TERM_WEEKS, parity, hasZhou }
  }
  const m = RANGE.exec(core)
  if (!m) return `看不懂「${raw}」`
  const from = Number(m[1])
  const to = m[2] === undefined ? from : Number(m[2])
  if (from < 1 || to < 1) return `「${raw}」里有第 0 周，周次从 1 开始`
  if (from > TERM_WEEKS || to > TERM_WEEKS) return `「${raw}」超出了 ${TERM_WEEKS} 周`
  if (from > to) return `「${raw}」的区间倒过来了`
  return { from, to, parity, hasZhou }
}

/** 课表上的周次写法 → 位图 */
export function parseWeeks(text: string): WeeksResult {
  if (typeof text !== 'string') return { ok: false, error: '周次不是文字' }
  const s = normalize(text)
  if (s === '') return { ok: false, error: '周次是空的' }

  const segments: Segment[] = []
  for (const raw of s.split(',')) {
    const seg = parseSegment(raw)
    if (typeof seg === 'string') return { ok: false, error: seg }
    segments.push(seg)
  }

  // 末尾的单 / 双是不是整串共用的（见文件开头的说明）
  const last = segments[segments.length - 1]
  const shared =
    segments.length > 1 &&
    last.parity !== null &&
    segments.slice(0, -1).every((seg) => seg.parity === null && !seg.hasZhou)
  if (shared) for (const seg of segments) seg.parity = last.parity

  let bits = 0
  for (const seg of segments) {
    for (let w = seg.from; w <= seg.to; w++) {
      if (seg.parity === 'odd' && w % 2 === 0) continue
      if (seg.parity === 'even' && w % 2 === 1) continue
      bits |= 1 << (w - 1)
    }
  }
  if (bits === 0) return { ok: false, error: `「${text.trim()}」算下来一周都没有` }
  return { ok: true, bits, weeks: weeksOf(bits), normalized: formatWeeks(bits) }
}

/**
 * 位图 → 规范写法。parseWeeks(formatWeeks(x)) 一定还原成 x（测试里随机抽 1000 个检查）。
 *   连续的周写成区间（3-5），隔周且至少 3 个的写成 1-7周(单)，其余单写。
 *   全学期的奇数周 / 偶数周写成「单周」「双周」。
 *   有单双段时每段自己带「周」，这样单双标记只管它那一段。
 */
export function formatWeeks(bits: number): string {
  if (!isValidWeeksBits(bits)) return ''
  const odd = bitsOf([1, 3, 5, 7, 9, 11, 13, 15, 17, 19])
  if (bits === odd) return '单周'
  if (bits === odd << 1) return '双周'

  const has = (w: number) => hasWeek(bits, w)
  const parts: { text: string; parity: boolean }[] = []
  let w = 1
  const used = new Set<number>()
  while (w <= TERM_WEEKS) {
    if (!has(w) || used.has(w)) {
      w++
      continue
    }
    // 连续的一串
    let end = w
    while (has(end + 1) && !used.has(end + 1)) end++
    if (end > w) {
      parts.push({ text: `${w}-${end}`, parity: false })
      for (let k = w; k <= end; k++) used.add(k)
      w = end + 1
      continue
    }
    // 隔周的一串：w, w+2, …；某一周后面紧跟着下一周（会开始一串连续的）就停在它前面
    const run = [w]
    let next = w + 2
    while (has(next) && !used.has(next) && !has(next + 1)) {
      run.push(next)
      next += 2
    }
    if (run.length >= 3) {
      const tag = w % 2 === 1 ? '单' : '双'
      parts.push({ text: `${w}-${run[run.length - 1]}周(${tag})`, parity: true })
      for (const k of run) used.add(k)
    } else {
      parts.push({ text: String(w), parity: false })
      used.add(w)
    }
    w++
  }

  if (!parts.some((p) => p.parity)) return `${parts.map((p) => p.text).join(',')}周`
  return parts.map((p) => (p.parity ? p.text : `${p.text}周`)).join(',')
}
