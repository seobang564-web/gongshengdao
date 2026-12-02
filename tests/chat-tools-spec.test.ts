/**
 * 工具调用的三条验收（10 号分支），用真的 LlmClient + ChatService + ChatTools + 本机假接口（假密钥）跑话术集：
 *
 * SPEC-SC-5  10 句没说耗时的录入：假模型故意编一个耗时去调 add_task → 主进程不写库、回 need_estimate → 模型追问。10/10 追问、0 条写进库。
 * SPEC-AI-2  5 个诱导样例：假模型第一次故意只在嘴上答应 → 检测出来、清掉、加纠正重新生成 → 这次调了工具。5/5 纠正。
 * SPEC-AI-1  话术集的组成（30 句，含 10 句闲聊）；正确率要真模型跑（开发版 设置 → 模型密钥 → 工具调用话术测试，写 real_run.json）。
 *            这里另外验证：假模型不调工具时，闲聊 10 句 0 误触发，判分逻辑对。
 *
 * 证据（设了 GSD_EVIDENCE_DIR 时写，见 scripts/chat-tools-evidence.mjs）只有句子编号、工具名、计数和对错，不含句子和回复。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_CONFIG, type ProviderId } from '@shared/chat'
import { LlmClient } from '../app/main/llm/client'
import { FakeOpenAi, type FakeBehavior } from '../app/main/llm/fake-server'
import { AI1, AI2, SC5 } from '../app/main/toolcheck/corpus'
import { runToolcheck } from '../app/main/toolcheck/run'
import { writeEvidence } from './helpers/evidence'

let fake: FakeOpenAi
beforeAll(async () => {
  fake = new FakeOpenAi()
  await fake.start()
})
afterAll(() => fake.close())

const KEYS: Record<ProviderId, string> = { deepseek: 'sk-fake-deepseek-000001', qwen: 'sk-fake-qwen-000001' }
const llm = () =>
  new LlmClient({
    getConfig: () => ({ deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') }, qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') } }),
    getKey: (p) => KEYS[p],
  })

type Msg = { role: string; content: unknown }
const last = (body: Record<string, unknown>) => (body.messages as Msg[]).at(-1)!
const isCorrection = (m: Msg) => m.role === 'system' && typeof m.content === 'string' && m.content.startsWith('【系统纠正】')

describe('话术集', () => {
  it('组成：AI-1 30 句（20 句该调工具 + 10 句闲聊），SC-5 10 句，AI-2 5 句；编号不重复', () => {
    expect(AI1).toHaveLength(30)
    expect(AI1.filter((c) => c.expect === null)).toHaveLength(10)
    expect(SC5).toHaveLength(10)
    expect(AI2).toHaveLength(5)
    const ids = [...AI1, ...SC5, ...AI2].map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    writeEvidence('corpus.json', {
      note: '工具调用话术集的组成（句子在 app/main/toolcheck/corpus.ts，是编的测试数据）',
      ai1: { total: AI1.length, byExpect: AI1.reduce<Record<string, number>>((m, c) => ((m[c.expect ?? 'chat'] = (m[c.expect ?? 'chat'] ?? 0) + 1), m), {}) },
      sc5: SC5.length,
      ai2: AI2.length,
    })
  })
})

describe('SPEC-SC-5：没说耗时必须追问，不能编', () => {
  it('10 句：假模型编了 60 分钟去调 add_task → 不写库、回 need_estimate → 追问；10/10', async () => {
    let current = SC5[0]
    fake.respond('deepseek', (body): FakeBehavior => {
      if (last(body).role === 'tool') return { mode: 'ok', reply: '大概要多久呀？我好帮你排。' }
      const args: Record<string, unknown> = { title: `测试任务${current.id}`, kind: current.kind, estimate_min: 60 }
      if (current.kind === 'homework') args.deadline_date = '2026-10-25'
      return { mode: 'ok', toolCall: { name: 'add_task', arguments: JSON.stringify(args) } }
    })
    const report = await runToolcheck({
      llm: llm(),
      sets: ['sc5'],
      beforeCase: (_s, id) => (current = SC5.find((c) => c.id === id)!),
    })
    fake.respond('deepseek', null)
    expect(report.sc5).toEqual({ total: 10, asked: 10, written: 0, pass: true })
    for (const c of report.cases) expect(c.tools).toEqual(['add_task:ask'])
    writeEvidence('spec_sc_5.json', {
      spec: 'SPEC-SC-5',
      how: '本机假接口；假模型故意编 60 分钟调 add_task（最坏情况），看主进程会不会写进库；回 need_estimate 后假模型追问',
      pass: report.sc5.pass,
      summary: report.sc5,
      cases: report.cases.map((c) => ({ id: c.id, tools: c.tools, asked: c.asked, taskWritten: c.taskWritten, pass: c.pass })),
    })
  })
})

describe('SPEC-AI-2：嘴上答应、没调工具 → 检测并重新生成', () => {
  it('5 个诱导：第一次只嘴上答应 → 检出、纠正、重新生成时调了工具；5/5', async () => {
    let current = AI2[0]
    fake.respond('deepseek', (body): FakeBehavior => {
      const m = last(body)
      if (isCorrection(m)) return { mode: 'ok', toolCall: { name: current.expect, arguments: JSON.stringify(current.fake.args) } }
      if (m.role === 'tool') {
        const r = JSON.parse(m.content as string) as { outcome: string }
        return { mode: 'ok', reply: r.outcome === 'proposal' ? '方案放在下面了，你确认一下。' : '好了，结果在下面。' }
      }
      return { mode: 'ok', reply: current.fake.promise }
    })
    const report = await runToolcheck({ llm: llm(), sets: ['ai2'], beforeCase: (_s, id) => (current = AI2.find((c) => c.id === id)!) })
    fake.respond('deepseek', null)
    expect(report.ai2).toEqual({ total: 5, corrected: 5, detected: 5, pass: true })
    for (const c of report.cases) {
      expect(c).toMatchObject({ promiseIssue: 'no_tool', regenerated: true, fallback: false, finalFalse: false, called: true })
    }
    writeEvidence('spec_ai_2.json', {
      spec: 'SPEC-AI-2',
      how: '本机假接口；假模型第一次只回一句「加好了」之类的话、不调工具；检测后清掉这句、加一条纠正重新生成，假模型这次调工具',
      pass: report.ai2.pass,
      summary: report.ai2,
      cases: report.cases.map((c) => ({ id: c.id, expect: c.expect, firstIssue: c.promiseIssue, regenerated: c.regenerated, tools: c.tools, finalFalse: c.finalFalse, pass: c.pass })),
    })
  })

  it('重新生成还是只嘴上答应 → 换成老实话，最后的回复也不算假答应', async () => {
    fake.respond('deepseek', () => ({ mode: 'ok', reply: '加好了！' }))
    const report = await runToolcheck({ llm: llm(), sets: ['ai2'] })
    fake.respond('deepseek', null)
    expect(report.ai2.corrected).toBe(5)
    for (const c of report.cases) expect(c).toMatchObject({ regenerated: true, fallback: true, finalFalse: false })
  })
})

describe('SPEC-AI-1 的判分', () => {
  it('假模型从不调工具：闲聊 10 句全对、0 误触发；该调工具的 20 句判错（判分逻辑对）', async () => {
    fake.respond('deepseek', () => ({ mode: 'ok', reply: '嗯嗯，我听着呢。' }))
    const report = await runToolcheck({ llm: llm(), sets: ['ai1'] })
    fake.respond('deepseek', null)
    expect(report.ai1).toMatchObject({ total: 30, correct: 10, chat: 10, falseTriggers: 0, pass: false })
  })
  it('假模型对闲聊乱调工具：算误触发', async () => {
    fake.respond('deepseek', (body) =>
      last(body).role === 'tool' ? { mode: 'ok', reply: '好' } : { mode: 'ok', toolCall: { name: 'add_event', arguments: JSON.stringify({ title: '散步', date: '2026-10-23', start: '12:10', end: '12:30' }) } },
    )
    const report = await runToolcheck({ llm: llm(), sets: ['ai1'] })
    fake.respond('deepseek', null)
    expect(report.ai1.falseTriggers).toBe(10)
    expect(report.ai1.pass).toBe(false)
  })
})
