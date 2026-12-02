/**
 * 字段解析（开题 3.3）：一个格子里的几行文字 → 一条或几条课程（课程名 / 教师 / 周次 / 教室）。
 *
 * 按特征认，不按位置（各校顺序、分隔符都不一样）：
 *   周次  含「周」且有数字，或「单周 / 双周」（解析交给 @shared/timetable 的 parseWeeks，这里只负责找出来）
 *   教室  以 @ 开头，或含「楼 / 馆 / 室 / 厅 / 中心 / 机房…」，或「字母 + 数字」「3-405」「101」这类
 *   教师  2–4 个汉字（可带「老师 / 教授」），且不像课程名
 *   噪声  「1-2节」「学分」「考试 / 考查」等，丢掉
 *   课程名 剩下的；相邻的几行剩余文字拼起来（长课程名会折成两行）
 *
 * 一格两门（单双周不同的课）：从上往下扫，当前这门已经有课程名和周次、又遇到像课程名的一行 → 下一门；
 * 当前这门已经有周次和教室 / 教师、又遇到一个周次 → 下一门（没写课程名就沿用上一门的课程名和教师）。
 *
 * 折行：一行占满了格子宽度、下一行只有一两个字 → 是同一行折下来的，接回去（「图书馆2楼报告厅许红」+「燕」）。
 *
 * 「周次,星期N,节次,教室」写在一行、用逗号隔开的（金智教务 ehall 这类，12-02 用户的课表）：
 *   「2-18周(双),星期1,1-2」+「节,力行楼3401」先按逗号 / 半截节次接回一行，再拆成周次、星期（记下来）、节次（记下来）、教室。
 */
import { clean, fixDigits, unionBox } from './text'
import type { Box, Field, TextLine } from './types'

/** 一格解析出来的一门课 */
export interface ParsedCourse {
  name: string
  teacher: string
  weeksText: string
  room: string
  conf: Record<Field, number | null>
  fixes: string[]
  box: Box | null
  /** 格子里自己写了「1-2节」「第9-10节」：按它定节次（比按格子位置推更可靠）；没写是 null */
  periods: [number, number] | null
  /** 格子里自己写了「星期1」：按它定星期；没写是 null */
  weekday: number | null
}

/**
 * 去掉课程名末尾的教学班号（用户 12-02 定）：「网络攻击与防御-01」→「网络攻击与防御」，「形势与政策(5)-22」→「形势与政策(5)」。
 * 只去「横线 / 下划线 + 1–3 位数字」结尾的；去完是空的就不去。
 */
export function stripSection(name: string): string {
  // 「-01」「_22」，以及金智教务的「[01]」「[46]」
  const s = name.replace(/\s*[-_－—]\s*\d{1,3}$/, '').replace(/\s*[[【]\d{1,3}[\]】]$/, '')
  return s.trim() ? s : name
}

/** 「星期1」「星期三」→ 1–7 */
const WEEKDAY_TOKEN = /^星期([1-7一二三四五六日天])$/
const DAY_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }
function weekdayToken(t: string): number | null {
  const m = WEEKDAY_TOKEN.exec(t)
  if (!m) return null
  return /\d/.test(m[1]) ? Number(m[1]) : DAY_NUM[m[1]]
}

/** 「1-2节」「第9-10节」「[01-02节]」→ [起, 止] */
function periodsOf(t: string): [number, number] | null {
  const m = /^\[?第?(\d{1,2})(?:-(\d{1,2}))?节\]?$/.exec(t)
  if (!m) return null
  const a = Number(m[1])
  const b = m[2] === undefined ? a : Number(m[2])
  return a >= 1 && b >= a && b <= 14 ? [a, b] : null
}

type Kind = 'weeks' | 'room' | 'teacher' | 'noise' | 'name'

interface Token {
  text: string
  kind: Kind
  conf: number
  line: number
}

const ROOM_WORD = /楼|馆|室|厅|中心|机房|实验|场|栋|座|号楼|^教\d|^教[一二三四五六七八九十]|学院|报告/
const COURSE_WORD =
  /学|论|理|概|基础|原理|导论|实验|设计|英语|数|物理|化学|语文|体育|政治|历史|地理|生物|程序|工程|分析|系统|方法|技术|管理|经济|法|艺术|音乐|美术|文学|语文|文化|文献|写作|心理|健康|军事|形势|政策|思想|网络|电路|信号|数据|计算|统计|代数|几何|函数|课|讲座|训练|安全|教育|研究|专业|选修|项目|实践|综合|制图|编译|操作|创新|创业|游泳|篮球|排球|足球|羽毛球|乒乓|网球|武术|太极|舞|瑜伽|健美|田径|日语|德语|法语|俄语|汉语|阅读|听力|口语|翻译/
const NOISE = [
  WEEKDAY_TOKEN,
  /^\[?第?\d{1,2}(-\d{1,2})?节\]?$/,
  /^\[?\d{1,2}(-\d{1,2})?节\]?$/,
  /^(学分|学时|总学时|周学时)[:：]?\d*(\.\d+)?$/,
  /^\d+(\.\d+)?(学分|学时)$/,
  /^(考试|考查|必修|选修|限选|任选|公选|讲课|上机|理论|实践|主修|辅修|重修)$/,
  /^(教学班|班级|课程号|选课号)[:：]?.*/,
  /^[\dA-Za-z().\-]{12,}$/, // 很长的课程代码
]
const WEEKS_IN = /[{\[(]?第?\d{1,2}(?:-\d{1,2})?(?:,\d{1,2}(?:-\d{1,2})?)*(?:周)?(?:[(]?[单双][)]?(?:周)?)?[}\])]?/g
const WEEKS_ONLY = /^[{\[(]?(?:[单双]周|全周)[}\])]?$/
const TEACHER_SUFFIX = /(老师|教授|副教授|讲师|助教)$/

function isWeeks(t: string): boolean {
  if (WEEKS_ONLY.test(t)) return true
  return /\d/.test(t) && /周/.test(t) && t.replace(WEEKS_IN, '') === ''
}

function isRoom(t: string): boolean {
  if (t.startsWith('@')) return true
  if (/^[A-Za-z]{1,3}-?\d{2,4}[A-Za-z]?$/.test(t)) return true
  if (/^\d{1,2}-\d{3,4}[A-Za-z]?$/.test(t)) return true
  if (/^\d{3,4}$/.test(t)) return true
  if (ROOM_WORD.test(t) && /\d/.test(t)) return true
  if (/^(体育馆|操场|图书馆|游泳馆|田径场|运动场|篮球场|网球场|体育场|报告厅|实验室|机房|线上|网课|在线)/.test(t)) return true
  return false
}

function isTeacher(t: string): boolean {
  const s = t.replace(TEACHER_SUFFIX, '')
  // 带了「老师 / 教授」的，单姓也算（「王老师」）
  const ok = s.length < t.length ? /^[一-龥·]{1,4}$/ : /^[一-龥·]{2,4}$/
  if (!ok.test(s)) return false
  return !COURSE_WORD.test(s) && !ROOM_WORD.test(s)
}

function isNoise(t: string): boolean {
  return NOISE.some((re) => re.test(t))
}

/** 一段文字可能粘了好几项：把周次、「教室 + 人名」「人名 + 教室」拆开 */
function splitStuck(t: string): string[] {
  // 周次夹在中间：张三1-16周、1-7周第二教学楼412
  WEEKS_IN.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = WEEKS_IN.exec(t))) {
    if (m[0] === '' ) {
      WEEKS_IN.lastIndex++
      continue
    }
    if (/周|单|双/.test(m[0]) && /\d/.test(m[0]) && m[0] !== t) {
      const before = t.slice(0, m.index)
      const after = t.slice(m.index + m[0].length)
      // 「教5-401」「3-405」这类教室里的数字别拆
      if (before && /[A-Za-z\-]$/.test(before)) break
      return [...(before ? splitStuck(before) : []), m[0], ...(after ? splitStuck(after) : [])]
    }
  }
  // 教室 + 人名：体育馆董芳娜、图书馆5楼报告厅吕鹏
  const rt = /^(.*(?:楼|馆|室|厅|中心|机房|场)[\dA-Za-z\-]*)([一-龥]{2,4})$/.exec(t)
  if (rt && isTeacher(rt[2]) && !/报告|厅|楼|馆|室|区|层|中心|号|栋|座|部|院|场/.test(rt[2])) return [rt[1], rt[2]]
  // 人名 + 教室：张三A101
  const tr = /^([一-龥]{2,4})([A-Za-z]{0,3}-?\d{3,4}[A-Za-z]?)$/.exec(t)
  if (tr && isTeacher(tr[1])) return [tr[1], tr[2]]
  return [t]
}

/** 去掉整段包着的括号：(1-16周) → 1-16周，{第1-16周} → 第1-16周 */
function unwrap(t: string): string {
  const m = /^[(\[{【](.*)[)\]}】]$/.exec(t)
  // 「[01]」「(5)」这种括号里只有一两位数的是班号 / 期数，留着括号（课程名末尾的班号靠括号认出来去掉）
  if (m && /^\d{1,3}$/.test(m[1])) return t
  return m && !/[()]/.test(m[1].replace(/\([单双]\)/g, '')) ? m[1] : t
}

/** 周次里的 l I | → 1、O o → 0（只在数字和横线旁边） */
function fixWeeks(t: string): string {
  return t
    .replace(/[Il|](?=[\d-])|(?<=[\d-])[Il|]/g, '1')
    .replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, '0')
}

/**
 * 折行接回去。只接「自己不可能是一项」的短行：
 *   1 个汉字（「许红」+「燕」、「…基本原理概」+「论」）；
 *   1–3 个数字 / 字母、上一行以数字 / 字母结尾（「@第三教学楼22」+「0」）；
 *   「厅 / 告厅 / 馆 / 楼 / 室」开头（「图书馆2楼报」+「告厅」）。
 * 两三个字的行（多半是老师名字）不接；课程名折成两行靠后面「相邻的课程名拼起来」处理。
 */
function joinWrapped(lines: TextLine[]): TextLine[] {
  const out: TextLine[] = []
  for (const l of lines) {
    const prev = out[out.length - 1]
    const t = clean(l.text).replace(/\s/g, '')
    const p = prev ? clean(prev.text) : ''
    const join =
      prev &&
      (/^[\u4e00-\u9fa5]$/.test(t) ||
        // 人名被折断：「图书馆2楼报告厅许」+「玉梅」、「第一教学楼209 许」+「刚红」
        (/(^|\s|[楼馆室厅场])[\u4e00-\u9fa5]$/.test(p) && /^[\u4e00-\u9fa5]{1,3}$/.test(t)) ||
        (/^[0-9A-Za-z-]{1,3}$/.test(t) && /[0-9A-Za-z-]$/.test(p)) ||
        /^(告厅|厅|馆|楼|室)/.test(t) ||
        // 「周次,星期N,节次,教室」一行写不下：上一行以逗号结尾，或节次被折断（「…1-2」+「节,…」、「…9-」+「10节,…」）
        (/[,，]$/.test(p) && /星期|周|节/.test(p)) ||
        (/星期/.test(p) && /[\d-]$/.test(p) && /^\d{0,2}节/.test(t)) ||
        // 括号没关上：「力行楼1203(大阶梯」+「教室)」
        (/\([^)]*$/.test(p) && /^[^(]*\)/.test(t) && t.length <= 8))
    if (join) {
      out[out.length - 1] = { text: prev.text + t, conf: Math.min(prev.conf, l.conf), box: unionBox([prev.box, l.box]) }
    } else out.push({ ...l })
  }
  return out
}

function tokenize(lines: TextLine[]): Token[] {
  const tokens: Token[] = []
  lines.forEach((l, i) => {
    // 「星期1」两边的逗号换成空格，免得和后面的「1-2节」粘成一段（「星期1,1-2节」）
    const text = clean(l.text).replace(/[,，]?\s*(星期[1-7一二三四五六日天])\s*[,，]?/g, ' $1 ').trim()
    const parts = text.split(/\s+|[/|◆◇•·;；]|(?<!\d)[,，](?!\d)|(?<=\D)[,，](?=\d)/).filter(Boolean)
    for (const p of parts) {
      for (const raw of splitStuck(p)) {
        const t = unwrap(raw.trim())
        if (!t) continue
        let kind: Kind
        const w = fixWeeks(t)
        if (isWeeks(w)) kind = 'weeks'
        else if (isNoise(t)) kind = 'noise'
        else if (isRoom(t) || isRoom(fixDigits(t).text)) kind = 'room'
        else if (isTeacher(t)) kind = 'teacher'
        else kind = 'name'
        tokens.push({ text: kind === 'weeks' ? w : t, kind, conf: l.conf, line: i })
      }
    }
  })
  return tokens
}

interface Group {
  name: Token[]
  teacher: Token[]
  weeks: Token[]
  room: Token[]
  lines: Set<number>
  periods: [number, number] | null
  weekday: number | null
}

const emptyGroup = (): Group => ({ name: [], teacher: [], weeks: [], room: [], lines: new Set(), periods: null, weekday: null })

function minConf(tokens: Token[]): number | null {
  return tokens.length ? Math.min(...tokens.map((t) => t.conf)) : null
}

/** 一格的文字 → 课程列表 */
export function parseCell(input: TextLine[]): ParsedCourse[] {
  const lines = joinWrapped(input.filter((l) => l.text.trim() !== ''))
  const tokens = tokenize(lines)
  const groups: Group[] = []
  let g = emptyGroup()
  for (const t of tokens) {
    if (t.kind === 'noise') {
      // 「1-2节」记下来，后面按它定节次
      const p = periodsOf(t.text)
      if (p && !g.periods) g.periods = p
      const d = weekdayToken(t.text)
      if (d && !g.weekday) g.weekday = d
      continue
    }
    const hasBody = g.weeks.length > 0
    if (t.kind === 'name') {
      // 已经有课程名和周次 → 这是下一门的课程名
      if (hasBody && (g.name.length > 0 || g.room.length > 0 || g.teacher.length > 0)) {
        groups.push(g)
        g = emptyGroup()
      }
      g.name.push(t)
    } else if (t.kind === 'weeks') {
      // 这门已经有周次，而且周次后面已经出现过教室 / 老师 → 下一门（可能没写课程名）
      if (g.weeks.length > 0) {
        const afterWeeks = [...g.room, ...g.teacher].some((x) => x.line >= g.weeks[g.weeks.length - 1].line)
        if (afterWeeks || t.line > g.weeks[g.weeks.length - 1].line + 1) {
          groups.push(g)
          g = emptyGroup()
        }
      }
      g.weeks.push(t)
    } else if (t.kind === 'room') g.room.push(t)
    else g.teacher.push(t)
    g.lines.add(t.line)
  }
  groups.push(g)

  const out: ParsedCourse[] = []
  for (const grp of groups) {
    if (!grp.name.length && !grp.weeks.length && !grp.room.length && !grp.teacher.length) {
      if (grp.periods && out.length && !out[out.length - 1].periods) out[out.length - 1].periods = grp.periods
      if (grp.weekday && out.length && !out[out.length - 1].weekday) out[out.length - 1].weekday = grp.weekday
      continue
    }
    // 没有课程名、却有两个以上「像老师」的：第一个其实是课程名（「篮球」「高数」这类短课程名）
    if (!grp.name.length && grp.teacher.length >= 2) grp.name.push(grp.teacher.shift()!)
    // 课程名折行、折下来的两三个字像人名（「复变函数与积分」+「变换」），后面还有真正的老师：接回课程名
    if (grp.name.length && grp.teacher.length >= 2 && grp.teacher[0].line === grp.name[grp.name.length - 1].line + 1) {
      grp.name.push(grp.teacher.shift()!)
    }
    const prev = out[out.length - 1]
    let name = stripSection(grp.name.map((t) => t.text).join(''))
    let teacher = grp.teacher.map((t) => t.text.replace(TEACHER_SUFFIX, '')).join('、')
    let nameConf = minConf(grp.name)
    let teacherConf = minConf(grp.teacher)
    // 第二门没写课程名：沿用上一门的
    if (!name && prev) {
      name = prev.name
      nameConf = prev.conf.name
      if (!teacher) {
        teacher = prev.teacher
        teacherConf = prev.conf.teacher
      }
    }
    // 只认出一个「老师」、没有课程名：其实是课程名
    if (!name && teacher && !teacher.includes('、')) {
      name = teacher
      nameConf = teacherConf
      teacher = ''
      teacherConf = null
    }
    // 只有老师 / 教室、没有课程名和周次的一组：并到上一门（比如第二个老师单独一行）
    if (!grp.name.length && !grp.weeks.length && prev) {
      if (grp.teacher.length && !prev.teacher) {
        prev.teacher = teacher
        prev.conf.teacher = teacherConf
      }
      if (grp.room.length && !prev.room) {
        prev.room = grp.room.map((t) => t.text.replace(/^@/, '')).join(' ')
        prev.conf.room = minConf(grp.room)
      }
      continue
    }
    const fixes: string[] = []
    let room = grp.room.map((t) => t.text.replace(/^@/, '')).join(' ')
    const fr = fixDigits(room)
    if (fr.fixed) {
      fixes.push(`教室「${room}」里的字母按形近数字改成了「${fr.text}」`)
      room = fr.text
    }
    const weeksText = grp.weeks.map((t) => t.text).join(',')
    const groupLines = [...grp.lines].map((i) => lines[i]).filter(Boolean)
    out.push({
      name,
      teacher,
      weeksText,
      room,
      conf: { name: nameConf, teacher: teacherConf, weeksText: minConf(grp.weeks), room: minConf(grp.room) },
      fixes,
      box: groupLines.length ? unionBox(groupLines.map((l) => l.box)) : null,
      periods: grp.periods ?? (!grp.name.length && prev ? prev.periods : null),
      weekday: grp.weekday ?? (!grp.name.length && prev ? prev.weekday : null),
    })
  }
  return out
}

/** 课程名前面的标记字：金智教务圈起来的「本」（本专业），也见过「选 / 重 / 辅」；OCR 认成「本」「本)」「(本)」 */
const MARKER = /^[(（]?([本选重辅修跨])[)）]?(?=[^\s)）])/

/**
 * 去掉课程名前的标记字（用户 12-02 的课表）。单个字可能就是课程名的一部分（「本草学」），所以只在整张表里
 * 至少 3 门、且一半以上的课都以标记字开头时才去；写成「(本)」「本)」带括号的总是去。
 */
export function stripMarkers<T extends { name: string }>(items: T[]): T[] {
  const marked = items.filter((d) => MARKER.test(d.name)).length
  const table = marked >= 3 && marked * 2 >= items.length
  return items.map((d) => {
    const m = MARKER.exec(d.name)
    if (!m) return d
    const paren = /[)）]/.test(m[0])
    if (!table && !paren) return d
    const name = d.name.slice(m[0].length)
    return name.trim() ? { ...d, name } : d
  })
}
