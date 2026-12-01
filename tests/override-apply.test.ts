/**
 * 调课的纯逻辑（3 号分支）：叠加规则（day.ts）、录入检查与前后对比（planOverride）、描述、撞课、列表。
 * 用开题报告 4.3 的那一周：第 1 周周一 2026-08-31，第 8 周周四 = 2026-10-22（双周），周六 = 2026-10-24。
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PERIOD_RULE,
  OVERRIDE_ACTION_NAMES,
  coursesOnDate,
  derivePeriods,
  describeOverride,
  findClashes,
  overrideItems,
  overrideProblem,
  parseWeeks,
  planOverride,
  type Course,
  type CourseOverride,
  type DayCourse,
  type TimetableSource,
} from '@shared/timetable'

const THU = '2026-10-22' // 第 8 周周四（双周）
const SAT = '2026-10-24' // 第 8 周周六
const THU9 = '2026-10-29' // 第 9 周周四（单周）

function bits(text: string): number {
  const r = parseWeeks(text)
  if (!r.ok) throw new Error(r.error)
  return r.bits
}
const slot = (id: number, courseId: number, weekday: number, a: number, b: number, weeksText: string, room: string) => ({
  id,
  courseId,
  weekday,
  startPeriod: a,
  endPeriod: b,
  weeks: bits(weeksText),
  weeksText,
  room,
})

const COURSES: Course[] = [
  { id: 1, name: '高等数学', teacher: '王老师', slots: [slot(11, 1, 4, 1, 2, '1-16周', 'A203'), slot(12, 1, 1, 3, 4, '1-16周', 'A203')] },
  { id: 2, name: '计算机网络', teacher: '李老师', slots: [slot(21, 2, 4, 3, 4, '2-16周(双)', 'B305')] },
  { id: 3, name: '大学物理实验', teacher: '', slots: [slot(31, 3, 4, 5, 6, '1-8,10-16周', '实验楼402')] },
  { id: 4, name: '线性代数', teacher: '', slots: [slot(41, 4, 4, 7, 8, '1-15周(单)', 'C101')] },
]

function src(overrides: CourseOverride[] = [], week1Monday: string | null = '2026-08-31'): TimetableSource {
  return { week1Monday, courses: COURSES, periods: derivePeriods(DEFAULT_PERIOD_RULE), overrides }
}

let seq = 0
function ov(p: Partial<CourseOverride> & Pick<CourseOverride, 'action' | 'date' | 'courseId'>): CourseOverride {
  return {
    id: ++seq,
    slotId: null,
    newDate: null,
    newStart: null,
    newEnd: null,
    newRoom: null,
    note: '',
    origin: 'manual',
    createdAt: 0,
    ...p,
  }
}

const tag = (c: DayCourse) => (c.override ? ` [${OVERRIDE_ACTION_NAMES[c.override.action]}]` : '')
const brief = (list: DayCourse[]) => list.map((c) => `${c.start}-${c.end} ${c.name} ${c.room}${tag(c)}`)

describe('叠加：四种动作', () => {
  it('没有调课：和原课表一样，removed 为空', () => {
    const day = coursesOnDate(THU, src())
    expect(brief(day.courses)).toEqual([
      '08:00-09:35 高等数学 A203',
      '10:00-11:35 计算机网络 B305',
      '14:00-15:35 大学物理实验 实验楼402',
    ])
    expect(day.removed).toEqual([])
  })

  it('停课：从当天的课里拿掉，放进 removed，时间教室是原来的', () => {
    const o = ov({ action: 'cancel', date: THU, slotId: 31, courseId: 3 })
    const day = coursesOnDate(THU, src([o]))
    expect(brief(day.courses)).toEqual(['08:00-09:35 高等数学 A203', '10:00-11:35 计算机网络 B305'])
    expect(brief(day.removed)).toEqual(['14:00-15:35 大学物理实验 实验楼402 [停课]'])
    expect(day.removed[0].override).toEqual({ id: o.id, action: 'cancel', from: null, to: null })
    expect(day.removed[0].slotId).toBe(31)
  })

  it('改时间（同一天）：原来那项进 removed 带去向，新时间加一项带来处', () => {
    const o = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: THU, newStart: 9, newEnd: 10 })
    const day = coursesOnDate(THU, src([o]))
    expect(brief(day.courses)).toEqual([
      '10:00-11:35 计算机网络 B305',
      '14:00-15:35 大学物理实验 实验楼402',
      '19:00-20:35 高等数学 A203 [改时间]',
    ])
    expect(day.removed[0].override?.to).toEqual({ date: THU, startPeriod: 9, endPeriod: 10, start: '19:00', end: '20:35', room: 'A203' })
    expect(day.courses[2].override?.from).toEqual({ date: THU, startPeriod: 1, endPeriod: 2, start: '08:00', end: '09:35', room: 'A203' })
    expect(day.courses[2]).toMatchObject({ slotId: 11, source: 'override', startMin: 19 * 60, endMin: 20 * 60 + 35 })
  })

  it('改时间（跨天、顺带改教室）：周四划掉，周六多一节', () => {
    const o = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'B201' })
    const thu = coursesOnDate(THU, src([o]))
    const sat = coursesOnDate(SAT, src([o]))
    expect(brief(thu.courses)).toEqual(['10:00-11:35 计算机网络 B305', '14:00-15:35 大学物理实验 实验楼402'])
    expect(thu.removed[0].override).toMatchObject({ action: 'move', to: { date: SAT, start: '10:00', end: '11:35', room: 'B201' } })
    expect(brief(sat.courses)).toEqual(['10:00-11:35 高等数学 B201 [改时间]'])
    expect(sat.courses[0].override?.from).toMatchObject({ date: THU, start: '08:00', room: 'A203' })
    expect(sat.removed).toEqual([])
  })

  it('改时间不填新教室：沿用原教室', () => {
    const o = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: SAT, newStart: 1, newEnd: 2 })
    expect(brief(coursesOnDate(SAT, src([o])).courses)).toEqual(['08:00-09:35 高等数学 A203 [改时间]'])
  })

  it('改教室：只换教室，from 是原来的教室', () => {
    const o = ov({ action: 'room', date: THU, slotId: 21, courseId: 2, newRoom: 'C305' })
    const day = coursesOnDate(THU, src([o]))
    expect(brief(day.courses)[1]).toBe('10:00-11:35 计算机网络 C305 [改教室]')
    expect(day.courses[1].override?.from?.room).toBe('B305')
    expect(day.removed).toEqual([])
  })

  it('补课：加一项，slotId 是 null；不填教室就是空', () => {
    const a = ov({ action: 'makeup', date: SAT, courseId: 4, newStart: 1, newEnd: 2, newRoom: 'C101' })
    const b = ov({ action: 'makeup', date: SAT, courseId: 2, newStart: 5, newEnd: 6 })
    const day = coursesOnDate(SAT, src([a, b]))
    expect(brief(day.courses)).toEqual(['08:00-09:35 线性代数 C101 [补课]', '14:00-15:35 计算机网络  [补课]'])
    expect(day.courses[0]).toMatchObject({ slotId: null, courseId: 4, teacher: '', source: 'override' })
  })

  it('补课和按课表的同一门课同一天并存（第 9 周周四线代本来就有）', () => {
    const o = ov({ action: 'makeup', date: THU9, courseId: 4, newStart: 9, newEnd: 10 })
    expect(coursesOnDate(THU9, src([o])).courses.filter((c) => c.name === '线性代数')).toHaveLength(2)
  })

  it('从上周调来的和本周原有的同一时段并存；本周的停课只停原有的那节', () => {
    const moved = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: THU9, newStart: 9, newEnd: 10 })
    const cancel = ov({ action: 'cancel', date: THU9, slotId: 11, courseId: 1 })
    const day = coursesOnDate(THU9, src([moved, cancel]))
    expect(brief(day.courses)).toEqual(['16:00-17:35 线性代数 C101', '19:00-20:35 高等数学 A203 [改时间]'])
    expect(brief(day.removed)).toEqual(['08:00-09:35 高等数学 A203 [停课]'])
  })

  it('同一天几条记录按 id 叠加，和传进来的顺序无关', () => {
    const list = [
      ov({ action: 'cancel', date: THU, slotId: 31, courseId: 3 }),
      ov({ action: 'room', date: THU, slotId: 21, courseId: 2, newRoom: 'C305' }),
      ov({ action: 'makeup', date: THU, courseId: 4, newStart: 7, newEnd: 8 }),
      ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: THU, newStart: 9, newEnd: 10 }),
    ]
    const a = coursesOnDate(THU, src(list))
    const b = coursesOnDate(THU, src(list.slice().reverse()))
    expect(b).toEqual(a)
    expect(brief(a.courses)).toEqual([
      '10:00-11:35 计算机网络 C305 [改教室]',
      '16:00-17:35 线性代数  [补课]',
      '19:00-20:35 高等数学 A203 [改时间]',
    ])
    expect(brief(a.removed)).toEqual(['08:00-09:35 高等数学 A203 [改时间]', '14:00-15:35 大学物理实验 实验楼402 [停课]'])
  })
})

describe('失效的记录不叠加', () => {
  it('原课表那天没有这节课（计网第 9 周不上）', () => {
    const o = ov({ action: 'cancel', date: THU9, slotId: 21, courseId: 2 })
    expect(overrideProblem(o, src([o]))).toMatch(/这天没有这节课/)
    expect(coursesOnDate(THU9, src([o]))).toEqual(coursesOnDate(THU9, src()))
  })

  it('调到学期外：两头都不动', () => {
    const o = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: '2027-02-01', newStart: 1, newEnd: 2 })
    expect(overrideProblem(o, src([o]))).toMatch(/不在学期里/)
    expect(coursesOnDate(THU, src([o]))).toEqual(coursesOnDate(THU, src()))
    expect(coursesOnDate('2027-02-01', src([o])).courses).toEqual([])
  })

  it('节次超出现在的节数、课已删、时段已删、没设学期', () => {
    const big = ov({ action: 'makeup', date: SAT, courseId: 4, newStart: 11, newEnd: 12 })
    expect(overrideProblem(big, src())).toMatch(/节次超出/)
    expect(coursesOnDate(SAT, src([big])).courses).toEqual([])
    expect(overrideProblem(ov({ action: 'makeup', date: SAT, courseId: 99, newStart: 1, newEnd: 2 }), src())).toMatch(/删了/)
    expect(overrideProblem(ov({ action: 'cancel', date: THU, slotId: 99, courseId: 1 }), src())).toMatch(/删了/)
    expect(overrideProblem(ov({ action: 'cancel', date: THU, slotId: 11, courseId: 1 }), src([], null))).toMatch(/学期/)
  })
})

describe('planOverride：录入检查与前后对比', () => {
  const ok = (input: Parameters<typeof planOverride>[0], overrides: CourseOverride[] = []) => {
    const plan = planOverride(input, src(overrides))
    expect(plan.errors).toEqual([])
    return plan
  }
  const err = (input: Parameters<typeof planOverride>[0], overrides: CourseOverride[] = [], s = src(overrides)) =>
    planOverride(input, s).errors.map((e) => `${e.where}: ${e.message}`)

  it('停课：draft 正确，前后对比只有那一天', () => {
    const plan = ok({ action: 'cancel', date: THU, slotId: 31, note: ' 老师出差 ' })
    expect(plan.draft).toEqual({
      action: 'cancel', date: THU, slotId: 31, courseId: 3, newDate: null, newStart: null, newEnd: null, newRoom: null, note: '老师出差',
    })
    expect(plan.days.map((d) => d.date)).toEqual([THU])
    expect(plan.days[0].before.courses).toHaveLength(3)
    expect(plan.days[0].after.courses).toHaveLength(2)
    expect(plan.summary).toBe('大学物理实验 · 10/22 周四 5-6节 停课')
  })

  it('改时间跨天：前后对比有两天；新教室和原来一样就当没改', () => {
    const plan = ok({ action: 'move', date: THU, slotId: 11, newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'A203' })
    expect(plan.draft?.newRoom).toBeNull()
    expect(plan.days.map((d) => d.date)).toEqual([THU, SAT])
    expect(brief(plan.days[1].after.courses)).toEqual(['10:00-11:35 高等数学 A203 [改时间]'])
    expect(plan.clashes).toEqual([])
  })

  it('撞课只警告：补课撞上计网、改时间撞上物理实验', () => {
    const a = ok({ action: 'makeup', date: THU, courseId: 4, newStart: 3, newEnd: 4 })
    expect(a.clashes.map((c) => [c.a.name, c.b.name])).toEqual([['计算机网络', '线性代数']])
    const b = ok({ action: 'move', date: THU, slotId: 11, newDate: THU, newStart: 6, newEnd: 7 })
    expect(b.clashes.map((c) => [c.a.name, c.b.name])).toEqual([['大学物理实验', '高等数学']])
  })

  it('格式错误', () => {
    expect(err({ action: 'swap' as never, date: THU })).toEqual(['action: 要选停课、改时间、改教室或补课'])
    expect(err({ action: 'cancel', date: '2026-10-32', slotId: 31 })).toEqual(['date: 日期不对'])
    expect(err({ action: 'cancel', date: THU })).toEqual(['slotId: 要选是哪一节课'])
    expect(err({ action: 'makeup', date: SAT, newStart: 1, newEnd: 2 })).toEqual(['courseId: 要选补哪门课'])
    expect(err({ action: 'move', date: THU, slotId: 11, newStart: 1, newEnd: 2 })).toEqual(['newDate: 要选调到哪天'])
    expect(err({ action: 'makeup', date: SAT, courseId: 4, newStart: 3, newEnd: 2 })).toEqual(['period: 结束节次不能早于开始节次'])
    expect(err({ action: 'makeup', date: SAT, courseId: 4, newStart: 10, newEnd: 11 })).toEqual(['period: 节次应在 1–10 之间'])
    expect(err({ action: 'room', date: THU, slotId: 21, newRoom: '  ' })).toEqual(['newRoom: 要填新教室'])
    expect(err({ action: 'cancel', date: THU, slotId: 31, note: '长'.repeat(61) })).toEqual(['note: 备注最多 60 个字'])
  })

  it('和课表对不上', () => {
    expect(err({ action: 'cancel', date: THU, slotId: 99 })).toEqual(['slotId: 找不到这节课（可能已经删了）'])
    expect(err({ action: 'makeup', date: SAT, courseId: 99, newStart: 1, newEnd: 2 })).toEqual(['courseId: 找不到这门课（可能已经删了）'])
    expect(err({ action: 'cancel', date: THU9, slotId: 21 })).toEqual(['slotId: 按课表，10/29 周四没有这节「计算机网络」'])
    expect(err({ action: 'move', date: THU, slotId: 11, newDate: '2027-03-01', newStart: 1, newEnd: 2 })).toEqual([
      'newDate: 调到的日期不在学期里（第 1–20 周）',
    ])
    expect(err({ action: 'makeup', date: '2026-08-20', courseId: 4, newStart: 1, newEnd: 2 })).toEqual([
      'date: 补课的日期不在学期里（第 1–20 周）',
    ])
    expect(err({ action: 'cancel', date: THU, slotId: 31 }, [], src([], null))[0]).toMatch(/^date: 还没设学期/)
  })

  it('没有变化的调课不让存', () => {
    expect(err({ action: 'room', date: THU, slotId: 21, newRoom: 'B305' })).toEqual(['newRoom: 和原来的教室一样'])
    expect(err({ action: 'move', date: THU, slotId: 11, newDate: THU, newStart: 1, newEnd: 2 })).toEqual(['period: 时间没变'])
    expect(err({ action: 'move', date: THU, slotId: 11, newDate: THU, newStart: 1, newEnd: 2, newRoom: 'B201' })).toEqual([
      'period: 时间没变；只改教室请选「改教室」',
    ])
  })

  it('一节课一天只能有一条；带 replace 就替换', () => {
    const old = ov({ action: 'room', date: THU, slotId: 21, courseId: 2, newRoom: 'C305' })
    expect(err({ action: 'cancel', date: THU, slotId: 21 }, [old])).toEqual([
      'slotId: 这节课这天已经有一条调课：计算机网络 · 10/22 周四 3-4节 教室 B305 → C305。先撤销它，再加新的',
    ])
    const plan = planOverride({ action: 'cancel', date: THU, slotId: 21 }, src([old]), { replace: true })
    expect(plan.errors).toEqual([])
    expect(plan.replaces).toBe(old)
    expect(brief(plan.days[0].before.courses)[1]).toBe('10:00-11:35 计算机网络 C305 [改教室]')
    expect(brief(plan.days[0].after.removed)).toEqual(['10:00-11:35 计算机网络 B305 [停课]'])
    // 别的周同一节、同一天别的课不算重复
    expect(err({ action: 'cancel', date: THU, slotId: 31 }, [old])).toEqual([])
  })
})

describe('描述、撞课、列表', () => {
  it('四种动作的一句话描述', () => {
    const s = src()
    expect(describeOverride(ov({ action: 'cancel', date: THU, slotId: 11, courseId: 1 }), s)).toBe('高等数学 · 10/22 周四 1-2节 停课')
    expect(
      describeOverride(ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'B201' }), s),
    ).toBe('高等数学 · 10/22 周四 1-2节 → 10/24 周六 3-4节，B201')
    expect(describeOverride(ov({ action: 'room', date: THU, slotId: 21, courseId: 2, newRoom: 'C305' }), s)).toBe(
      '计算机网络 · 10/22 周四 3-4节 教室 B305 → C305',
    )
    expect(describeOverride(ov({ action: 'makeup', date: SAT, courseId: 4, newStart: 1, newEnd: 2, newRoom: 'C101' }), s)).toBe(
      '线性代数 · 10/24 周六 1-2节 补课，C101',
    )
  })

  it('findClashes：首尾相接不算撞', () => {
    const day = coursesOnDate(THU, src()).courses
    expect(findClashes(day)).toEqual([])
    const o = ov({ action: 'makeup', date: THU, courseId: 4, newStart: 2, newEnd: 3 })
    const withMakeup = coursesOnDate(THU, src([o])).courses
    expect(findClashes(withMakeup).map((c) => `${c.a.name}/${c.b.name}`)).toEqual(['高等数学/线性代数', '线性代数/计算机网络'])
  })

  it('列表：按原来那天排，带课程名、描述、失效原因、最晚那天', () => {
    const a = ov({ action: 'move', date: THU, slotId: 11, courseId: 1, newDate: SAT, newStart: 3, newEnd: 4 })
    const b = ov({ action: 'cancel', date: THU9, slotId: 21, courseId: 2 }) // 失效
    const c = ov({ action: 'makeup', date: '2026-10-20', courseId: 4, newStart: 1, newEnd: 2 })
    const items = overrideItems(src([b, a, c]))
    expect(items.map((i) => i.id)).toEqual([c.id, a.id, b.id])
    expect(items[1]).toMatchObject({ courseName: '高等数学', lastDate: SAT, problem: null })
    expect(items[2].problem).toMatch(/这天没有这节课/)
  })
})
