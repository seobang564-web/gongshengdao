/**
 * SPEC-TM-3：调课用覆盖记录，不修改原课表；每条覆盖可单独撤销。
 * 测试方法：停课、改时间、改教室、补课各 1 次，再逐条撤销；每一步都核对当天显示，撤销后恢复原样。
 *
 * 走真实的数据库层（内存库 + 全部迁移），课表用开题报告 4.3 的例子：
 *   第 8 周周四（2026-10-22，双周）高等数学 1-2 节 A203、计算机网络 3-4 节 B305、大学物理实验 5-6 节 实验楼402；
 *   线性代数是单周课，第 8 周周四不上；改时间把高数调到同一周的周六（2026-10-24）。
 * 撤销故意不按添加的倒序（先撤第 3 条、再第 1 条、第 4 条、第 2 条），证明每条都能单独撤。
 * 设了 GSD_EVIDENCE_DIR 时把逐步结果写进 spec_tm3.json（npm run evidence:override）。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb } from '../app/main/db'
import { addOverride, removeOverride } from '../app/main/db/overrides'
import { getDay, listCourses, saveCourse, setTerm } from '../app/main/db/timetable'
import { OVERRIDE_ACTION_NAMES, dayText, type DayCourse, type DayInfo, type OverrideInput } from '@shared/timetable'
import { writeEvidence } from './helpers/evidence'

const THU = '2026-10-22'
const SAT = '2026-10-24'

/** 一节课显示成一行字：时间、课程、教室，调过的带上标记 */
function line(c: DayCourse): string {
  const base = `${c.start}-${c.end} ${c.name}${c.room ? ' ' + c.room : ''}`
  const o = c.override
  if (!o) return base
  if (o.action === 'move' && o.to) return `${base} [调到 ${dayText(o.to.date)} ${o.to.start}]`
  if (o.action === 'move' && o.from) return `${base} [调课，原 ${dayText(o.from.date)} ${o.from.start}]`
  if (o.action === 'room') return `${base} [改教室，原 ${o.from?.room}]`
  return `${base} [${OVERRIDE_ACTION_NAMES[o.action]}]`
}
const view = (d: DayInfo) => ({ courses: d.courses.map(line), removed: d.removed.map(line) })

const db = openDb(':memory:')
migrate(db, MIGRATIONS)
afterAll(() => db.close())

const s = (weekday: number, a: number, b: number, weeksText: string, room: string) => ({ weekday, startPeriod: a, endPeriod: b, weeksText, room })
setTerm(db, { date: THU, week: 8 })
const math = saveCourse(db, { name: '高等数学', teacher: '王老师', slots: [s(4, 1, 2, '1-16周', 'A203'), s(1, 3, 4, '1-16周', 'A203')] })
const net = saveCourse(db, { name: '计算机网络', teacher: '李老师', slots: [s(4, 3, 4, '2-16周(双)', 'B305')] })
const lab = saveCourse(db, { name: '大学物理实验', teacher: '', slots: [s(4, 5, 6, '1-8,10-16周', '实验楼402')] })
const linear = saveCourse(db, { name: '线性代数', teacher: '', slots: [s(4, 7, 8, '1-15周(单)', 'C101')] })
const mathThu = math.slots.find((x) => x.weekday === 4)!.id

const originalTimetable = listCourses(db)
const original = { [THU]: getDay(db, THU), [SAT]: getDay(db, SAT) }

interface Step {
  step: string
  summary: string
  expected: Record<string, { courses: string[]; removed: string[] }>
  actual: Record<string, { courses: string[]; removed: string[] }>
  timetableUnchanged: boolean
  pass: boolean
}
const steps: Step[] = []

function record(step: string, summary: string, expected: Step['expected']): Step['actual'] {
  const actual = { [THU]: view(getDay(db, THU)), [SAT]: view(getDay(db, SAT)) }
  const timetableUnchanged = JSON.stringify(listCourses(db)) === JSON.stringify(originalTimetable)
  steps.push({ step, summary, expected, actual, timetableUnchanged, pass: timetableUnchanged && JSON.stringify(actual) === JSON.stringify(expected) })
  return actual
}

// —— 每一步之后应该看到的 ——
const ORIGINAL = {
  [THU]: { courses: ['08:00-09:35 高等数学 A203', '10:00-11:35 计算机网络 B305', '14:00-15:35 大学物理实验 实验楼402'], removed: [] },
  [SAT]: { courses: [], removed: [] },
}

const ids: Record<string, number> = {}
function add(key: string, input: OverrideInput): string {
  const { override, plan } = addOverride(db, input)
  ids[key] = override.id
  return plan.summary
}
function undo(key: string): string {
  const removed = removeOverride(db, ids[key])
  expect(removed?.id).toBe(ids[key])
  return `撤销 #${removed!.id}`
}

describe('SPEC-TM-3 调课覆盖：四种各一次，再逐条撤销', () => {
  it('0. 原课表', () => {
    expect(record('原课表', '', ORIGINAL)).toEqual(ORIGINAL)
  })

  const afterCancel = {
    [THU]: { courses: ['08:00-09:35 高等数学 A203', '10:00-11:35 计算机网络 B305'], removed: ['14:00-15:35 大学物理实验 实验楼402 [停课]'] },
    [SAT]: { courses: [], removed: [] },
  }
  it('1. 停课：物理实验这周四停', () => {
    const summary = add('cancel', { action: 'cancel', date: THU, slotId: lab.slots[0].id, note: '老师出差' })
    expect(record('加：停课', summary, afterCancel)).toEqual(afterCancel)
  })

  const afterMove = {
    [THU]: {
      courses: ['10:00-11:35 计算机网络 B305'],
      removed: ['08:00-09:35 高等数学 A203 [调到 10/24 周六 10:00]', '14:00-15:35 大学物理实验 实验楼402 [停课]'],
    },
    [SAT]: { courses: ['10:00-11:35 高等数学 B201 [调课，原 10/22 周四 08:00]'], removed: [] },
  }
  it('2. 改时间：高数从周四 1-2 节调到周六 3-4 节、B201', () => {
    const summary = add('move', { action: 'move', date: THU, slotId: mathThu, newDate: SAT, newStart: 3, newEnd: 4, newRoom: 'B201' })
    expect(record('加：改时间', summary, afterMove)).toEqual(afterMove)
  })

  const afterRoom = {
    [THU]: { courses: ['10:00-11:35 计算机网络 C305 [改教室，原 B305]'], removed: afterMove[THU].removed },
    [SAT]: afterMove[SAT],
  }
  it('3. 改教室：计网这周四改到 C305', () => {
    const summary = add('room', { action: 'room', date: THU, slotId: net.slots[0].id, newRoom: 'C305' })
    expect(record('加：改教室', summary, afterRoom)).toEqual(afterRoom)
  })

  const afterMakeup = {
    [THU]: { courses: [...afterRoom[THU].courses, '16:00-17:35 线性代数 C101 [补课]'], removed: afterRoom[THU].removed },
    [SAT]: afterMove[SAT],
  }
  it('4. 补课：线代（单周课，本周不上）周四 7-8 节补一次', () => {
    const summary = add('makeup', { action: 'makeup', date: THU, courseId: linear.id, newStart: 7, newEnd: 8, newRoom: 'C101' })
    expect(record('加：补课', summary, afterMakeup)).toEqual(afterMakeup)
  })

  it('5. 撤销改教室：计网回到 B305，其余不动', () => {
    const expected = {
      [THU]: { courses: ['10:00-11:35 计算机网络 B305', '16:00-17:35 线性代数 C101 [补课]'], removed: afterMove[THU].removed },
      [SAT]: afterMove[SAT],
    }
    expect(record('撤销：改教室', undo('room'), expected)).toEqual(expected)
  })

  it('6. 撤销停课：物理实验回来', () => {
    const expected = {
      [THU]: {
        courses: ['10:00-11:35 计算机网络 B305', '14:00-15:35 大学物理实验 实验楼402', '16:00-17:35 线性代数 C101 [补课]'],
        removed: ['08:00-09:35 高等数学 A203 [调到 10/24 周六 10:00]'],
      },
      [SAT]: afterMove[SAT],
    }
    expect(record('撤销：停课', undo('cancel'), expected)).toEqual(expected)
  })

  it('7. 撤销补课：线代消失', () => {
    const expected = {
      [THU]: {
        courses: ['10:00-11:35 计算机网络 B305', '14:00-15:35 大学物理实验 实验楼402'],
        removed: ['08:00-09:35 高等数学 A203 [调到 10/24 周六 10:00]'],
      },
      [SAT]: afterMove[SAT],
    }
    expect(record('撤销：补课', undo('makeup'), expected)).toEqual(expected)
  })

  it('8. 撤销改时间：高数回到周四，周六空了 → 和原课表完全一样', () => {
    expect(record('撤销：改时间', undo('move'), ORIGINAL)).toEqual(ORIGINAL)
    // 不只是显示一样：查出来的整个结构和最开始逐字段相等
    expect(getDay(db, THU)).toEqual(original[THU])
    expect(getDay(db, SAT)).toEqual(original[SAT])
    expect(db.get<{ n: number }>('SELECT count(*) AS n FROM course_override')!.n).toBe(0)
  })

  it('整个过程原课表（course、course_slot）一次都没变', () => {
    expect(steps).toHaveLength(9)
    expect(steps.every((x) => x.timetableUnchanged)).toBe(true)
    expect(steps.every((x) => x.pass)).toBe(true)
    writeEvidence('spec_tm3.json', {
      spec: 'SPEC-TM-3',
      method: '停课、改时间、改教室、补课各 1 次，再逐条撤销（顺序：改教室 → 停课 → 补课 → 改时间）',
      timetable: '开题报告 4.3：第 8 周周四 2026-10-22；改时间调到同周周六 2026-10-24',
      pass: steps.every((x) => x.pass),
      steps,
    })
  })
})
