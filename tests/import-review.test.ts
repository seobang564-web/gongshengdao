/**
 * 核对页的标黄规则（SPEC-TT-5）和 AI 核验对比（8 号分支，用户 12-02 定的「本地为主 → AI 核验 → 用户同意或微调」）。
 * SPEC-TT-5：置信度 < 0.85、周次解析失败、同时段周次重叠三类各造 2 个，全部标黄；没确认完不能保存，逐个处理完才能保存。
 */
import { describe, expect, it } from 'vitest'
import {
  adoptAi,
  confirmAll,
  confirmableCount,
  confirmDraft,
  crossCheck,
  editDraft,
  fromVlm,
  makeDraft,
  parseVlmJson,
  reviewState,
  toCourseInputs,
  type Draft,
  type ReviewContext,
} from '@shared/timetable-import'
import { writeEvidence } from './helpers/evidence'

const CTX: ReviewContext = { periodCount: 11, existing: [] }
let n = 0
function draft(over: Partial<Draft> & { name: string }, conf = 0.99): Draft {
  const d = makeDraft(`d${++n}`, 'grid', {
    name: over.name,
    teacher: over.teacher ?? '张三',
    weeksText: over.weeksText ?? '1-16周',
    room: over.room ?? 'A101',
    conf: { name: conf, teacher: conf, weeksText: conf, room: conf },
  }, { weekday: over.weekday ?? 1, startPeriod: over.startPeriod ?? 1, endPeriod: over.endPeriod ?? 2, box: [0, 0, 10, 10] })
  return { ...d, ...over, key: d.key }
}
const kinds = (ds: Draft[], key: string) => reviewState(ds, CTX).flags[key].filter((f) => !f.resolved).map((f) => f.kind)

describe('SPEC-TT-5：三类问题各 2 个全部标黄，未确认不能保存', () => {
  it('6 个样例全部标黄、保存不可用；逐个处理后才能保存', () => {
    n = 0
    const clean = draft({ name: '正常的课', weekday: 5 })
    // 置信度 < 0.85（2 个）
    const low1 = { ...draft({ name: '高等数学', weekday: 2 }), conf: { name: 0.99, teacher: 0.99, weeksText: 0.99, room: 0.72 } }
    const low2 = { ...draft({ name: '线性代数', weekday: 3 }), conf: { name: 0.61, teacher: 0.99, weeksText: 0.99, room: 0.99 } }
    // 周次解析失败（2 个）：写法看不懂、没识别到周次
    const bad1 = draft({ name: '大学英语', weekday: 4, weeksText: '1-16节' })
    const bad2 = draft({ name: '形势与政策', weekday: 4, startPeriod: 5, endPeriod: 6, weeksText: '' })
    // 同时段周次重叠（2 个，同一对）：「单」「双」漏认，两门课都成了 1-16 周
    const ov1 = draft({ name: '大学物理', weekday: 6, startPeriod: 3, endPeriod: 4, weeksText: '1-16周' })
    const ov2 = draft({ name: '物理实验', weekday: 6, startPeriod: 3, endPeriod: 4, weeksText: '1-16周', teacher: '李四' })
    let ds = [clean, low1, low2, bad1, bad2, ov1, ov2]

    const s0 = reviewState(ds, CTX)
    const flagged = [low1, low2, bad1, bad2, ov1, ov2].map((d) => ({ name: d.name, kinds: kinds(ds, d.key) }))
    expect(flagged.map((f) => f.kinds)).toEqual([['low_conf'], ['low_conf'], ['weeks_invalid'], ['weeks_invalid'], ['overlap'], ['overlap']])
    expect(s0.pending).toEqual([low1.key, low2.key, bad1.key, bad2.key, ov1.key, ov2.key])
    expect(kinds(ds, clean.key)).toEqual([])
    expect(s0.canSave).toBe(false)
    expect(s0.blockers.join()).toMatch(/6 条/)

    // 周次解析失败点「确认」没用，只能改
    const steps: { step: string; pending: number; canSave: boolean }[] = []
    const record = (step: string) => {
      const s = reviewState(ds, CTX)
      steps.push({ step, pending: s.pending.length, canSave: s.canSave })
      return s
    }
    const set = (d: Draft) => (ds = ds.map((x) => (x.key === d.key ? d : x)))
    set(confirmDraft(ds.find((d) => d.key === bad1.key)!))
    expect(record('周次解析失败的点确认（无效）').pending).toHaveLength(6)

    set(confirmDraft(ds.find((d) => d.key === low1.key)!))
    record('置信度低的 1：确认无误')
    set(editDraft(ds.find((d) => d.key === low2.key)!, 'name', '线性代数B'))
    record('置信度低的 2：改了那个字段')
    set(editDraft(ds.find((d) => d.key === bad1.key)!, 'weeksText', '1-16周'))
    record('周次失败 1：改成能解析的写法')
    set(editDraft(ds.find((d) => d.key === bad2.key)!, 'weeksText', '第8周'))
    record('周次失败 2：填上周次')
    set(editDraft(ds.find((d) => d.key === ov1.key)!, 'weeksText', '1-15周(单)'))
    expect(record('重叠 1：改成单周').pending).toHaveLength(2) // 1-15周(单) 和 1-16周 还是有交集，两条都还黄着
    set(editDraft(ds.find((d) => d.key === ov2.key)!, 'weeksText', '2-16周(双)'))
    const last = record('重叠 2：改成双周')
    expect(last.pending.length).toBe(0)
    expect(last.canSave).toBe(true)
    expect(steps.slice(0, -1).every((s) => !s.canSave)).toBe(true)

    writeEvidence('spec_tt_5.json', {
      rule: '置信度 < 0.85、周次解析失败、同时段周次重叠三类各 2 个，全部标黄；未确认时保存不可用',
      samples: flagged,
      initial: { pending: s0.pending.length, canSave: s0.canSave, blockers: s0.blockers },
      steps,
      pass: true,
    })
  })

  it('重叠也可以两条都点「确认无误」（确实两门都上）', () => {
    const a = draft({ name: '选修A', weekday: 3, startPeriod: 9, endPeriod: 10 })
    const b = draft({ name: '选修B', weekday: 3, startPeriod: 10, endPeriod: 11, teacher: '王五' })
    let ds = [a, b]
    expect(reviewState(ds, CTX).pending).toHaveLength(2)
    ds = [confirmDraft(a), b]
    expect(reviewState(ds, CTX).pending).toEqual([b.key])
    ds = [confirmDraft(a), confirmDraft(b)]
    expect(reviewState(ds, CTX).canSave).toBe(true)
  })

  it('确认以后又改了这条：确认作废，按新内容重新判断', () => {
    const a = { ...draft({ name: '概率论' }), conf: { name: 0.7, teacher: 0.99, weeksText: 0.99, room: 0.99 } }
    const ok = confirmDraft(a)
    expect(reviewState([ok], CTX).canSave).toBe(true)
    // 改的是别的字段：确认作废，名字的低置信度又露出来
    const changed = editDraft(ok, 'room', 'B202')
    expect(reviewState([changed], CTX).pending).toEqual([a.key])
  })

  it('同一门课两条重叠（录重了）：不能靠确认，只能删或改', () => {
    const a = draft({ name: '数据结构', weekday: 2 })
    const b = draft({ name: '数据结构', weekday: 2, startPeriod: 2, endPeriod: 3 })
    const s = reviewState([confirmDraft(a), confirmDraft(b)], CTX)
    expect(s.canSave).toBe(false)
    expect(s.flags[a.key].some((f) => f.kind === 'duplicate' && !f.canConfirm)).toBe(true)
  })

  it('课程名空、节次超出现在的节数：只能改', () => {
    const a = draft({ name: '' })
    const b = draft({ name: '晚课', startPeriod: 12, endPeriod: 13 })
    const s = reviewState([confirmDraft(a), confirmDraft(b)], CTX)
    expect(s.canSave).toBe(false)
    expect(s.flags[b.key][0].message).toMatch(/一天只有 11 节/)
  })

  it('全部确认无误：能确认的一次确认，周次没看懂 / 重复 / 不合法的留着自己改', () => {
    const low = { ...draft({ name: '高数', weekday: 1 }), conf: { name: 0.6, teacher: 0.99, weeksText: 0.99, room: 0.99 } }
    const ov1 = draft({ name: '选修A', weekday: 2, startPeriod: 9, endPeriod: 10 })
    const ov2 = draft({ name: '选修B', weekday: 2, startPeriod: 9, endPeriod: 10, teacher: '王五' })
    const badWeeks = draft({ name: '英语', weekday: 3, weeksText: '1-16节' })
    const dup1 = draft({ name: '数据结构', weekday: 4 })
    const dup2 = draft({ name: '数据结构', weekday: 4, startPeriod: 2, endPeriod: 3 })
    const empty = draft({ name: '', weekday: 5 })
    const ok = draft({ name: '正常', weekday: 6 })
    const ds = [low, ov1, ov2, badWeeks, dup1, dup2, empty, ok]
    const before = reviewState(ds, CTX)
    expect(before.pending).toHaveLength(7)
    expect(confirmableCount(before)).toBe(3)

    const r = confirmAll(ds, CTX)
    expect(r.confirmed).toBe(3)
    expect(r.left).toBe(4)
    const after = reviewState(r.drafts, CTX)
    expect(after.pending).toEqual([badWeeks.key, dup1.key, dup2.key, empty.key])
    expect(r.drafts.find((d) => d.key === ok.key)).toBe(ok) // 本来没黄的不动
    expect(confirmableCount(after)).toBe(0)
    // 一键确认之后再改某条：那条的确认照样作废
    expect(reviewState(r.drafts.map((d) => (d.key === low.key ? editDraft(d, 'room', 'B1') : d)), CTX).pending).toContain(low.key)
  })

  it('全局提示没点「知道了」不能保存', () => {
    const a = draft({ name: '高数' })
    expect(reviewState([a], CTX, ['没有表格线'], false).canSave).toBe(false)
    expect(reviewState([a], CTX, ['没有表格线'], true).canSave).toBe(true)
  })

  it('「追加」时和已有课表的课比重叠；完全一样的已有时段不标（保存时跳过）', () => {
    const a = draft({ name: '高数', weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '1-16周' })
    const b = draft({ name: '英语', weekday: 1, startPeriod: 3, endPeriod: 4, weeksText: '1-16周' })
    const ctx: ReviewContext = {
      periodCount: 11,
      existing: [
        { name: '高数', teacher: '张三', weekday: 1, startPeriod: 1, endPeriod: 2, weeks: 0xffff },
        { name: '物理', teacher: '', weekday: 1, startPeriod: 4, endPeriod: 5, weeks: 1 },
      ],
    }
    const s = reviewState([a, b], ctx)
    expect(s.flags[a.key]).toEqual([])
    expect(s.flags[b.key].map((f) => f.kind)).toEqual(['overlap'])
  })
})

describe('AI 核验：本地为主，AI 的说法逐字段对比', () => {
  const ai = [
    { name: '高等数学', teacher: '张三', weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '1-16周', room: 'A107' },
    { name: '线性代数', teacher: '李四', weekday: 2, startPeriod: 3, endPeriod: 4, weeksText: '1-16周', room: 'B202' },
    { name: '体育', teacher: '', weekday: 5, startPeriod: 7, endPeriod: 8, weeksText: '1-16周', room: '体育馆' },
  ]

  it('配上的逐字段比：不一致的标黄（可采用 AI）；本地置信度低但 AI 一致的不再标黄；两边各自多的标黄', () => {
    n = 0
    const local = [
      draft({ name: '高等数学', room: 'A101' }),
      { ...draft({ name: '线性代数', teacher: '李四', weekday: 2, startPeriod: 3, endPeriod: 4, room: 'B202' }), conf: { name: 0.6, teacher: 0.99, weeksText: 0.99, room: 0.99 } },
      draft({ name: '只有本地有', weekday: 3 }),
    ]
    const checked = crossCheck(local, ai)
    expect(checked).toHaveLength(4)
    const s = reviewState(checked, CTX)
    const by = (name: string) => checked.find((d) => d.name === name)!
    expect(s.flags[by('高等数学').key].filter((f) => !f.resolved).map((f) => [f.kind, f.field, f.ai])).toEqual([['ai_mismatch', 'room', 'A107']])
    expect(s.flags[by('线性代数').key].every((f) => f.resolved)).toBe(true) // 置信度 0.6 但 AI 一致
    expect(s.flags[by('只有本地有').key].map((f) => f.kind)).toEqual(['local_only'])
    expect(s.flags[by('体育').key].map((f) => f.kind)).toEqual(['ai_only'])
    expect(s.canSave).toBe(false)

    // 用户：采用 AI 的教室、确认本地独有的、确认 AI 独有的
    const fixed = checked.map((d) =>
      d.name === '高等数学' ? adoptAi(d, 'room') : d.name === '只有本地有' || d.name === '体育' ? confirmDraft(d) : d,
    )
    expect(fixed.find((d) => d.name === '高等数学')!.room).toBe('A107')
    expect(reviewState(fixed, CTX).canSave).toBe(true)
  })

  it('不采用 AI、自己改或确认本地的也行', () => {
    const [a] = crossCheck([draft({ name: '高等数学', room: 'A101' })], [ai[0]])
    expect(reviewState([confirmDraft(a)], CTX).canSave).toBe(true)
    expect(reviewState([editDraft(a, 'room', 'A105')], CTX).canSave).toBe(true)
  })

  it('模型输出格式检查：去掉 ```json 包裹，不合格的条目丢掉', () => {
    const r = parseVlmJson('```json\n{"courses":[{"name":"高数","teacher":"张三","weekday":1,"startPeriod":1,"endPeriod":2,"weeks":"1-16周","room":"A101"},{"name":"","weekday":1},{"name":"坏的","weekday":9,"startPeriod":1}]}\n```', 11)
    expect(r).toEqual({ ok: true, courses: [{ name: '高数', teacher: '张三', weekday: 1, startPeriod: 1, endPeriod: 2, weeksText: '1-16周', room: 'A101' }] })
    expect(parseVlmJson('不是 JSON').ok).toBe(false)
    expect(parseVlmJson({ foo: 1 }).ok).toBe(false)
    expect(parseVlmJson({ courses: [{ name: 'x' }] }).ok).toBe(false)
  })

  it('本地和聚类都失败时 AI 的结果直接当草稿：全部标黄要确认', () => {
    const ds = fromVlm(ai)
    expect(ds.every((d) => d.source === 'vlm' && d.box === null)).toBe(true)
    expect(reviewState(ds, CTX).pending).toHaveLength(3)
  })
})

describe('草稿 → 课程录入', () => {
  it('按「课程名 + 教师」归成一门课，多条是它的多个上课时间', () => {
    const ds = [
      draft({ name: '高等数学', weekday: 1 }),
      draft({ name: '高等数学', weekday: 3, room: 'A102' }),
      draft({ name: '高等数学', teacher: '王五', weekday: 4 }),
      draft({ name: ' 英语 ', weekday: 2 }),
    ]
    const cs = toCourseInputs(ds)
    expect(cs.map((c) => [c.name, c.teacher, c.slots.map((s) => s.weekday)])).toEqual([
      ['高等数学', '张三', [1, 3]],
      ['英语', '张三', [2]],
      ['高等数学', '王五', [4]],
    ])
  })
})
