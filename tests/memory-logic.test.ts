/**
 * 记忆和主动消息的纯逻辑（11 号）：抽取结果的校验、合并去重、检索打分、写进上下文的样子、关心类消息的时机。
 */
import { describe, expect, it } from 'vitest'
import {
  DAY_MS,
  MERGE_COSINE,
  bigramSim,
  memoryLines,
  mergePlan,
  parseExtraction,
  parseLocalTime,
  rankMemories,
  recency,
  type MemoryItem,
} from '@shared/memory'
import { CARE_INTERVAL_MS, FOLLOW_STALE_MS, afterCare, followupTemplate, greetingTemplate, planCare, speakInstruction } from '@shared/proactive'
import { localMs } from '@shared/reminders'

const NOW = new Date('2026-12-07T19:00:00').getTime()

function unit(...xs: number[]): Float32Array {
  const v = new Float32Array(512)
  xs.forEach((x, i) => (v[i] = x))
  const n = Math.hypot(...xs) || 1
  for (let i = 0; i < xs.length; i++) v[i] /= n
  return v
}

const mem = (id: number, content: string, extra: Partial<MemoryItem> = {}): MemoryItem => ({
  id,
  content,
  type: 'experience',
  importance: 3,
  followAt: null,
  updatedAt: NOW,
  vec: null,
  ...extra,
})

describe('抽取结果的解析', () => {
  it('当地时间：日期 + 钟点；只有日期按 20:00；不存在的日子不收', () => {
    expect(parseLocalTime('2026-12-10 18:30')).toBe(localMs('2026-12-10', 18 * 60 + 30))
    expect(parseLocalTime('2026-12-10')).toBe(localMs('2026-12-10', 20 * 60))
    expect(parseLocalTime('2026-2-30 10:00')).toBeNull()
    expect(parseLocalTime('下周三')).toBeNull()
    expect(parseLocalTime(null)).toBeNull()
  })

  it('JSON 数组（可以包在 ```json 里、对象里）；坏的条目丢掉；字段夹到范围', () => {
    const raw = '好的：\n```json\n[{"content":"  12 月 10 日考研模拟考，有点紧张 ","type":"plan","importance":9,"follow_at":"2026-12-10 20:00"},{"type":"plan"},{"content":"喜欢草莓","type":"???","importance":"x"}]\n```'
    const r = parseExtraction(raw, NOW)!
    expect(r).toHaveLength(2)
    expect(r[0]).toEqual({ content: '12 月 10 日考研模拟考，有点紧张', type: 'plan', importance: 5, followAt: localMs('2026-12-10', 1200) })
    expect(r[1]).toMatchObject({ content: '喜欢草莓', type: 'experience', importance: 3, followAt: null })
    expect(parseExtraction('{"memories":[{"content":"a"}]}', NOW)).toHaveLength(1)
    expect(parseExtraction('[]', NOW)).toEqual([])
  })

  it('不是 JSON 数组 → null（这次算失败，下次再试）', () => {
    expect(parseExtraction('我没看懂', NOW)).toBeNull()
    expect(parseExtraction('{"a":1}', NOW)).toBeNull()
  })

  it('跟进时间早于现在、超过 180 天的当作没有；内容截到 80 字；一次最多 10 条', () => {
    const items = [
      { content: '过去的', follow_at: '2026-12-01 20:00' },
      { content: '太远的', follow_at: '2027-12-01 20:00' },
      { content: '长'.repeat(200) },
      ...Array.from({ length: 20 }, (_, i) => ({ content: `第${i}条` })),
    ]
    const r = parseExtraction(JSON.stringify(items), NOW)!
    expect(r).toHaveLength(10)
    expect(r[0].followAt).toBeNull()
    expect(r[1].followAt).toBeNull()
    expect(r[2].content).toHaveLength(80)
  })
})

describe('合并去重', () => {
  it('余弦 ≥ 阈值合并（新说法、重要度取大、新的跟进时间重新跟进），低于阈值新增', () => {
    const existing = [mem(1, '周三有模拟考', { vec: unit(1, 0), importance: 4, followAt: 100 }), mem(2, '喜欢草莓', { vec: unit(0, 1) })]
    const c = (content: string) => ({ content, type: 'plan' as const, importance: 2, followAt: 200 })
    const cos = MERGE_COSINE + 0.01
    const near = unit(cos, Math.sqrt(1 - cos * cos))
    const far = unit(0.5, 0, Math.sqrt(0.75))
    const acts = mergePlan(existing, [
      { candidate: c('12 月 9 日（周三）模拟考'), vec: near },
      { candidate: c('周五面试'), vec: far },
    ])
    expect(acts).toHaveLength(2)
    expect(acts[0]).toMatchObject({ kind: 'merge', id: 1, importance: 4, followAt: 200, resetFollow: true })
    expect(acts[1]).toMatchObject({ kind: 'insert' })
  })

  it('同一批里重复的并成一条；文字相同（去掉标点）直接合并', () => {
    const acts = mergePlan(
      [mem(5, '不喜欢吃香菜。')],
      [
        { candidate: { content: '周末去爬山', type: 'plan', importance: 2, followAt: null }, vec: null },
        { candidate: { content: '周末去爬山！', type: 'plan', importance: 4, followAt: 300 }, vec: null },
        { candidate: { content: '不喜欢吃香菜', type: 'preference', importance: 3, followAt: null }, vec: null },
      ],
    )
    expect(acts).toHaveLength(2)
    expect(acts[0]).toMatchObject({ kind: 'insert', candidate: { content: '周末去爬山！', importance: 4, followAt: 300 } })
    expect(acts[1]).toMatchObject({ kind: 'merge', id: 5, resetFollow: false, followAt: null })
  })

  it('没有向量时用字的二元组重合度（只有几乎同样的说法才过 0.6，宁可不合并）', () => {
    expect(bigramSim('高数一直听不懂，有点焦虑', '高数一直听不懂，有点焦虑啊')).toBeGreaterThan(0.6)
    expect(bigramSim('高数一直听不懂，有点焦虑', '大学物理一直听不懂，有点焦虑')).toBeLessThan(0.6)
    expect(bigramSim('高数一直听不懂', '喜欢草莓蛋糕')).toBe(0)
  })
})

describe('检索', () => {
  it('0.6 × 相似度 + 0.25 × 重要度 / 5 + 0.15 × 0.98^天数，取前 5', () => {
    const q = unit(1, 0)
    const one = rankMemories({ text: '', vec: q }, [mem(1, 'a', { vec: unit(1, 0), importance: 1, updatedAt: NOW - 100 * DAY_MS })], NOW)
    expect(one[0].score).toBeCloseTo(0.6 * 1 + 0.25 * (1 / 5) + 0.15 * Math.pow(0.98, 100), 9)
    expect(one[0].by).toBe('cosine')
    const items = [
      mem(1, 'a', { vec: unit(1, 0), importance: 1, updatedAt: NOW - 100 * DAY_MS }),
      mem(2, 'b', { vec: unit(0, 1), importance: 5, updatedAt: NOW }),
      ...Array.from({ length: 6 }, (_, i) => mem(10 + i, `c${i}`, { vec: unit(0.5, 0.5), importance: 3, updatedAt: NOW - i * DAY_MS })),
    ]
    const r = rankMemories({ text: '', vec: q }, items, NOW)
    // c 们（相似 0.71、重要度 3、新）> a（完全相似但 100 天前、重要度 1）> b（不相关但重要）
    expect(r.map((x) => x.item.id)).toEqual([10, 11, 12, 13, 14])
    const all = rankMemories({ text: '', vec: q }, items, NOW, 8)
    expect(all.map((x) => x.item.id).slice(-3)).toEqual([15, 1, 2])
    expect(recency(NOW - 10 * DAY_MS, NOW)).toBeCloseTo(Math.pow(0.98, 10), 9)
  })

  it('写进上下文：「MM-DD 说：…」，整行放不下就不放，合计 ≤ 800', () => {
    const r = rankMemories({ text: 'x', vec: null }, [mem(1, '甲'.repeat(70)), mem(2, '乙'.repeat(70))], NOW)
    // 分数一样时 id 大的在前
    expect(memoryLines(r)).toEqual([`12-07 说：${'乙'.repeat(70)}`, `12-07 说：${'甲'.repeat(70)}`])
    const lines = memoryLines(r, 100)
    expect(lines).toHaveLength(1)
  })
})

describe('关心类消息（跟进、问候）的时机', () => {
  const base = { nowMs: NOW, present: true, quiet: false, state: { greetedOn: null, lastCareAt: null }, due: [] as { id: number; content: string; followAt: number }[] }
  it('不在、睡觉时段不说；每小时最多一条', () => {
    expect(planCare({ ...base, present: false }).why).toBe('absent')
    expect(planCare({ ...base, quiet: true }).why).toBe('quiet')
    expect(planCare({ ...base, state: { greetedOn: null, lastCareAt: NOW - CARE_INTERVAL_MS + 1 } }).why).toBe('cooldown')
    expect(planCare({ ...base, state: { greetedOn: null, lastCareAt: NOW - CARE_INTERVAL_MS } }).speak).toEqual({ kind: 'greeting' })
  })

  it('有到期的跟进先跟进（今天没问候过就顺便打招呼，算一条）；问候每天一次', () => {
    const due = [{ id: 7, content: '模拟考', followAt: NOW - 60_000 }]
    const p = planCare({ ...base, due })
    expect(p.speak).toEqual({ kind: 'followup', memoryId: 7, content: '模拟考', greet: true })
    const s = afterCare(base.state, p.speak!, NOW)
    expect(s).toEqual({ greetedOn: '2026-12-07', lastCareAt: NOW })
    expect(planCare({ ...base, state: { greetedOn: '2026-12-07', lastCareAt: NOW - 2 * CARE_INTERVAL_MS } }).why).toBe('nothing')
  })

  it('过了 3 天还没见到用户：不问了', () => {
    const due = [
      { id: 1, content: '很久以前', followAt: NOW - FOLLOW_STALE_MS - 1 },
      { id: 2, content: '昨天', followAt: NOW - DAY_MS },
    ]
    const p = planCare({ ...base, present: false, due })
    expect(p.skip).toEqual([1])
    expect(planCare({ ...base, due }).speak).toMatchObject({ kind: 'followup', memoryId: 2 })
  })

  it('模板和事由', () => {
    expect(followupTemplate('周三模拟考')).toBe('对了，之前你说「周三模拟考」，后来怎么样了？')
    expect(greetingTemplate(new Date('2026-12-07T08:00:00').getTime(), [])).toBe('早。今天没有课。')
    expect(greetingTemplate(new Date('2026-12-07T14:00:00').getTime(), [{ name: '计网', start: '10:00' }, { name: '高数', start: '08:00' }])).toBe('下午好。今天有 2 节课，第一节是高数，08:00 开始。')
    expect(speakInstruction('事由')).toContain('【现在由你先开口】')
  })
})
