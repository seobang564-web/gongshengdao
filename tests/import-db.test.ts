/**
 * 导入的课表写库（8 号分支）：替换 / 追加两种合并、保留时段 id 和调课记录、整批检查、SPEC-TT-6（核对后保存的课表显示正确）。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import { addOverride, listOverrides } from '../app/main/db/overrides'
import { applyImport, previewImport } from '../app/main/db/timetable-import'
import { TimetableInputError, getDay, listCourses, saveCourse, setPeriods, setTerm } from '../app/main/db/timetable'
import { DEFAULT_PERIOD_RULE, derivePeriods, parseWeeks, weekdayOf, dateOfWeek, type CourseInput } from '@shared/timetable'
import { confirmDraft, makeDraft, reviewState, scoreRows, toCourseInputs, type CourseRow, type Draft } from '@shared/timetable-import'
import { writeEvidence } from './helpers/evidence'

const open: Db[] = []
function fresh(periods = 12): Db {
  const db = openDb(':memory:')
  open.push(db)
  migrate(db, MIGRATIONS)
  const rule = { ...DEFAULT_PERIOD_RULE, count: periods }
  setPeriods(db, { rule, rows: derivePeriods(rule) })
  setTerm(db, { date: '2026-09-07', week: 1 })
  return db
}
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

const slot = (weekday: number, start: number, end: number, weeksText = '1-16周', room = '') => ({ weekday, startPeriod: start, endPeriod: end, weeksText, room })

describe('合并：替换现有课表（默认）', () => {
  it('同名的课对上：星期和节次没变的时段保留 id（调课记录还在），其余删掉；导入里没有的旧课整门删', () => {
    const db = fresh()
    const math = saveCourse(db, { name: '高等数学', teacher: '张三', slots: [slot(1, 1, 2, '1-16周', 'A101'), slot(3, 3, 4, '1-16周', 'A101')] })
    const old = saveCourse(db, { name: '上学期的课', teacher: '', slots: [slot(2, 1, 2)] })
    // 调课：高数周一那节停一次（会保留），旧课补一次课（会跟着删）
    addOverride(db, { action: 'cancel', date: '2026-09-14', slotId: math.slots[0].id })
    addOverride(db, { action: 'makeup', date: '2026-09-16', courseId: old.id, newStart: 5, newEnd: 6 })
    addOverride(db, { action: 'cancel', date: '2026-09-16', slotId: math.slots[1].id })

    const incoming: CourseInput[] = [
      { name: '高等数学', teacher: '张三', slots: [slot(1, 1, 2, '1-15周(单)', 'A105'), slot(5, 1, 2)] },
      { name: '线性代数', teacher: '李四', slots: [slot(2, 3, 4)] },
    ]
    const preview = previewImport(db, incoming, 'replace').summary
    expect(preview).toMatchObject({ addCourses: 1, updateCourses: 1, removeCourses: 1, keepSlots: 1, addSlots: 2, removeSlots: 2, removeOverrides: 2 })
    expect(listCourses(db)).toHaveLength(2) // 预览不写库

    const s = applyImport(db, incoming, 'replace')
    expect(s).toEqual(preview)
    const after = listCourses(db)
    expect(after.map((c) => c.name).sort()).toEqual(['线性代数', '高等数学'])
    const m = after.find((c) => c.name === '高等数学')!
    expect(m.id).toBe(math.id)
    const mon = m.slots.find((x) => x.weekday === 1)!
    expect(mon.id).toBe(math.slots[0].id) // 保留原 id
    expect([mon.weeksText, mon.room]).toEqual(['1-15周(单)', 'A105'])
    expect(listOverrides(db).map((o) => o.slotId)).toEqual([math.slots[0].id]) // 留下的那条调课
  })

  it('课表本来是空的：全部新建', () => {
    const db = fresh()
    const s = applyImport(db, [{ name: '高数', teacher: '', slots: [slot(1, 1, 2)] }], 'replace')
    expect(s).toMatchObject({ addCourses: 1, addSlots: 1, removeCourses: 0 })
  })
})

describe('合并：追加', () => {
  it('已有的课不动；同名同教师的并成一门只加新时段；完全一样的时段跳过', () => {
    const db = fresh()
    const math = saveCourse(db, { name: '高等数学', teacher: '张三', slots: [slot(1, 1, 2, '1-16周', 'A101')] })
    saveCourse(db, { name: '英语', teacher: '', slots: [slot(2, 1, 2)] })
    const s = applyImport(
      db,
      [
        { name: '高等数学', teacher: '张三', slots: [slot(1, 1, 2, '1-16周', 'A101'), slot(4, 3, 4)] },
        { name: '高等数学', teacher: '王五', slots: [slot(5, 1, 2)] },
      ],
      'append',
    )
    expect(s).toMatchObject({ addCourses: 1, updateCourses: 1, removeCourses: 0, skipSlots: 1, addSlots: 2 })
    const after = listCourses(db)
    expect(after).toHaveLength(3)
    const m = after.find((c) => c.id === math.id)!
    expect(m.slots.map((x) => x.weekday)).toEqual([1, 4])
    expect(m.slots[0].id).toBe(math.slots[0].id)
  })
})

describe('整批检查：有一门不对就全部不写', () => {
  it('节次超出现在的节数、周次解析不了、课程名空', () => {
    const db = fresh(10)
    saveCourse(db, { name: '原来的课', teacher: '', slots: [slot(1, 1, 2)] })
    const bad: CourseInput[][] = [
      [{ name: '晚课', teacher: '', slots: [slot(1, 11, 12)] }],
      [{ name: '坏周次', teacher: '', slots: [slot(1, 1, 2, '1-16节')] }],
      [{ name: '', teacher: '', slots: [slot(1, 1, 2)] }],
    ]
    for (const b of bad) expect(() => applyImport(db, [{ name: '好的', teacher: '', slots: [slot(2, 1, 2)] }, ...b], 'replace')).toThrow(TimetableInputError)
    expect(() => applyImport(db, [], 'replace')).toThrow(/没有要导入的课/)
    expect(listCourses(db).map((c) => c.name)).toEqual(['原来的课'])
  })
})

describe('SPEC-TT-6：核对后保存的课表显示正确', () => {
  /** 一份真值当作「核对完的草稿」走完整的保存流程，再从库里按天查回来逐条比 */
  function roundTrip(name: string, truth: CourseRow[], periods: number) {
    const db = fresh(Math.max(periods, 12))
    let drafts: Draft[] = truth.map((t, i) =>
      makeDraft(`d${i + 1}`, 'grid', t, { weekday: t.weekday, startPeriod: t.startPeriod, endPeriod: t.endPeriod, box: null }),
    )
    drafts = drafts.map(confirmDraft)
    const state = reviewState(drafts, { periodCount: Math.max(periods, 12), existing: [] })
    expect(state.canSave, `${name}：${state.blockers.join()}`).toBe(true)
    applyImport(db, toCourseInputs(drafts), 'replace')

    // 从库里读回：课程表周视图用的就是 listCourses；再按天查（getDay）核对每周哪天有哪些课
    const saved: CourseRow[] = listCourses(db).flatMap((c) =>
      c.slots.map((s) => ({ name: c.name, teacher: c.teacher, weeksText: s.weeksText, room: s.room, weekday: s.weekday, startPeriod: s.startPeriod, endPeriod: s.endPeriod })),
    )
    const score = scoreRows(truth, saved)
    let dayChecks = 0
    let dayOk = 0
    for (let week = 1; week <= 20; week++) {
      for (let wd = 1; wd <= 7; wd++) {
        const date = dateOfWeek('2026-09-07', week, wd)
        const expected = truth
          .filter((t) => t.weekday === wd && (parseWeeks(t.weeksText) as { bits: number }).bits & (1 << (week - 1)))
          .map((t) => `${t.startPeriod}-${t.endPeriod} ${t.name}`)
          .sort()
        const got = getDay(db, date).courses.map((c) => `${c.startPeriod}-${c.endPeriod} ${c.name}`).sort()
        dayChecks++
        if (JSON.stringify(got) === JSON.stringify(expected) && weekdayOf(date) === wd) dayOk++
      }
    }
    return { name, courses: truth.length, fieldAccuracy: score.accuracy, extra: score.extra, dayChecks, dayOk }
  }

  it('合成课表的真值 + 手造的单双周、多区间课表：保存后逐字段、逐天 100% 一致', () => {
    const fix = join(__dirname, 'fixtures', 'timetable-import')
    const sets = readdirSync(fix)
      .filter((f) => f.endsWith('.truth.json'))
      .map((f) => JSON.parse(readFileSync(join(fix, f), 'utf8')) as { image: string; periods: number; courses: CourseRow[] })
    sets.push({
      image: 'handmade',
      periods: 11,
      courses: [
        { name: '大学物理', teacher: '王一', weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '1-15周(单)', room: 'A101' },
        { name: '物理实验', teacher: '王二', weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '2-16周(双)', room: '实验楼101' },
        { name: '形势与政策', teacher: '', weekday: 3, startPeriod: 11, endPeriod: 11, weeksText: '第8周', room: 'D501' },
        { name: '数据库', teacher: '', weekday: 5, startPeriod: 5, endPeriod: 7, weeksText: '1-8,10-16周', room: '信息楼301' },
        { name: '大学物理', teacher: '王一', weekday: 4, startPeriod: 3, endPeriod: 4, weeksText: '1-16周', room: 'A102' },
      ],
    })
    const results = sets.map((s) => roundTrip(s.image, s.courses, s.periods))
    writeEvidence('spec_tt_6.json', {
      rule: '核对后保存的课表显示正确：真值当作核对完的草稿 → 保存 → listCourses 逐字段比 + getDay 逐天（20 周 × 7 天）比',
      results,
      pass: results.every((r) => r.fieldAccuracy === 1 && r.extra === 0 && r.dayOk === r.dayChecks),
    })
    for (const r of results) {
      expect(r.fieldAccuracy, r.name).toBe(1)
      expect(r.extra, r.name).toBe(0)
      expect(r.dayOk, r.name).toBe(r.dayChecks)
    }
  })
})
