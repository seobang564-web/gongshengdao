/**
 * 空闲时段（T-P1-02，SPEC-SC-1）：空闲 = 作息窗口 − 课程 − 作息固定项 − 缓冲时间。
 *
 * 主用例是开题报告 4.3 的第 8 周周四：课程走 coursesOnDate（2、3 号分支，和主进程 getDay 同一套），
 * 作息用迁移 004 写进去的默认四项，缓冲用默认设置；结果必须和报告里的三段完全一致。
 * 设了 GSD_EVIDENCE_DIR 时写 spec_sc1.json（npm run evidence:scheduler）。
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCHEDULE_CONFIG,
  clockMin,
  dayTimeline,
  freeSlots,
  spanText,
  type DayCourses,
  type RoutineItem,
  type ScheduleConfig,
} from '@shared/schedule'
import { coursesOnDate, type CourseOverride } from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'
import { ROUTINE, THU, TIMETABLE, dayCourses, m } from './helpers/schedule-fixtures'

const cfg = (p: Partial<ScheduleConfig> = {}): ScheduleConfig => ({ ...DEFAULT_SCHEDULE_CONFIG, ...p })
const free = (day: DayCourses, routine: RoutineItem[] = ROUTINE, c = cfg(), from = 0, minus: [number, number][] = []) =>
  freeSlots(day, routine, c, from, minus).map(spanText)

describe('SPEC-SC-1 开题 4.3：第 8 周周四', () => {
  const day = dayCourses(THU)
  const expected = ['07:10–07:35', '16:10–17:30', '19:30–23:00']
  const actual = free(day)
  const timeline = dayTimeline(day, ROUTINE, cfg())

  it('当天的课：高数 1-2、计网 3-4（双周）、物理实验 5-6；线性代数单周不上', () => {
    expect(coursesOnDate(THU, TIMETABLE).courses.map((c) => `${c.start}-${c.end} ${c.name} ${c.room}`)).toEqual([
      '08:00-09:35 高等数学 A203',
      '10:00-11:35 计算机网络 B305',
      '14:00-15:35 大学物理实验 实验楼402',
    ])
  })

  it('三个空闲段和报告一致', () => {
    expect(actual).toEqual(expected)
  })

  it('计算过程：报告表格里的每一行都能在时间线上找到', () => {
    const rows = timeline.map((r) => `${r.start}–${r.end} ${r.status}`)
    // 报告的「08:00–11:35 1-4 节课程，中间 25 分钟课间不安排任务」：课间被课后 35 分钟、课前 15 分钟的缓冲盖满
    expect(rows).toContain('07:00–07:10 busy')
    expect(rows).toContain('07:10–07:35 free')
    expect(rows).toContain('07:35–08:00 busy')
    expect(rows).toContain('09:35–10:00 buffer')
    // 午休后：13:30 + 10 = 13:40，实验课前路程从 13:45 起，中间只剩 5 分钟，太短不用
    expect(rows).toContain('13:40–13:45 short')
    expect(rows).toContain('15:35–16:10 buffer')
    expect(rows).toContain('16:10–17:30 free')
    expect(rows).toContain('19:20–19:30 buffer')
    expect(rows).toContain('19:30–23:00 free')
    expect(timeline.find((r) => r.start === '15:35')!.reasons).toEqual(['大学物理实验 课后路程', '大学物理实验 课后休息'])
  })

  writeEvidence('spec_sc1.json', {
    spec: 'SPEC-SC-1',
    case: '开题报告 4.3：第 8 周周四（2026-10-22，双周）',
    input: {
      courses: day.courses.map((c) => `${spanText([c.startMin, c.endMin])} ${c.name}`),
      routine: ROUTINE.map((r) => `${r.start}–${r.end} ${r.name}（后缓冲 ${r.bufferAfter ?? DEFAULT_SCHEDULE_CONFIG.afterOther} 分钟）`),
      config: DEFAULT_SCHEDULE_CONFIG,
    },
    expected,
    actual,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    timeline,
    notes: [
      '报告写「13:30 后扣除去实验楼的路程只剩 15 分钟」没算午休后 10 分钟的缓冲；算上是 13:40–13:45 共 5 分钟，同样太短不用，结论一致。',
      '起床洗漱后不留缓冲（作息项可以单独设缓冲，默认数据里设 0），所以 07:10 起就是空闲，和报告一致。',
    ],
  })
})

describe('空闲时段的边界情况', () => {
  const empty = (extra?: DayCourses['extra']): DayCourses => ({ date: THU, courses: [], extra })

  it('没有课：只扣作息和作息后缓冲', () => {
    expect(free(empty())).toEqual(['07:10–07:35', '08:10–11:40', '13:40–17:30', '19:30–23:00'])
  })

  it('当前时刻之后：从当前时刻向上取整到 5 分钟开始；裁完太短的段丢掉', () => {
    expect(free(dayCourses(THU), ROUTINE, cfg(), 16 * 60 + 15)).toEqual(['16:15–17:30', '19:30–23:00'])
    // 17:15 起只剩 15 分钟（< 20），丢掉
    expect(free(dayCourses(THU), ROUTINE, cfg(), 17 * 60 + 15)).toEqual(['19:30–23:00'])
  })

  it('短于 minFreeSlot 的段丢掉，调小阈值就留下', () => {
    expect(free(dayCourses(THU), ROUTINE, cfg({ minFreeSlot: 5 }))).toContain('13:40–13:45')
    expect(free(dayCourses(THU), ROUTINE, cfg({ minFreeSlot: 26 }))).not.toContain('07:10–07:35')
  })

  it('缓冲时长可设：课后休息改成 0，下午空闲从 15:50 开始', () => {
    expect(free(dayCourses(THU), ROUTINE, cfg({ afterClassRest: 0 }))).toContain('15:50–17:30')
  })

  it('临时活动：占用 + 结束后 10 分钟', () => {
    const r = free(empty([{ startMin: m('19:30'), endMin: m('20:00'), name: '班会' }]))
    expect(r).toContain('20:10–23:00')
    expect(r).not.toContain('19:30–23:00')
  })

  it('作息项按星期过滤：只在周一到周五的早饭，周六不扣', () => {
    const weekdaysOnly = ROUTINE.map((r) => (r.id === 2 ? { ...r, weekdays: 0b0011111 } : r))
    expect(free({ date: '2026-10-24', courses: [] }, weekdaysOnly)).toContain('07:10–11:40')
    expect(free({ date: THU, courses: [] }, weekdaysOnly)).toContain('07:10–07:35')
  })

  it('作息项和课重叠时取并集；课超出窗口的部分裁掉', () => {
    const late: DayCourses = { date: THU, courses: [{ startMin: m('22:00'), endMin: m('23:30'), name: '晚课' }] }
    expect(free(late, ROUTINE)).toEqual(['07:10–07:35', '08:10–11:40', '13:40–17:30', '19:30–21:45'])
    const overlap: DayCourses = { date: THU, courses: [{ startMin: m('11:00'), endMin: m('12:00'), name: '课' }] }
    expect(free(overlap)).toContain('08:10–10:45')
  })

  it('窗口可以到 24:00', () => {
    expect(free(empty(), ROUTINE, cfg({ dayEnd: '24:00' })).at(-1)).toBe('19:30–24:00')
    expect(clockMin('24:00')).toBe(1440)
  })

  it('扣掉保留的块（minus）', () => {
    expect(free(dayCourses(THU), ROUTINE, cfg(), 0, [[m('19:30'), m('20:30')]])).toEqual(['07:10–07:35', '16:10–17:30', '20:30–23:00'])
  })

  it('调课叠加以后的课程：停掉物理实验，下午从午休后一直空到晚饭', () => {
    const cancel: CourseOverride = {
      id: 1, action: 'cancel', date: THU, slotId: 3, courseId: 3,
      newDate: null, newStart: null, newEnd: null, newRoom: null, note: '', origin: 'manual', createdAt: 0,
    }
    const src = { ...TIMETABLE, overrides: [cancel] }
    expect(free(dayCourses(THU, src))).toEqual(['07:10–07:35', '13:40–17:30', '19:30–23:00'])
  })
})
