/**
 * 聊天的两条验收（9 号分支），用真的 ChatService + LlmClient + 本机假接口（假密钥），在「发请求」这一层抓包：
 *
 * SPEC-0-3  发往云端的只有当次对话需要的文字：请求体里没有图片、只有最近 20 轮（更早的只以摘要出现）；
 *           摘要请求只带刚挤出最近 20 轮的那几轮；AI 核验关着时导入课表不发任何请求，打开并同意后只发那一张图。
 * SPEC-AI-5 主模型不可用时切换备用模型或提示，日程功能不受影响：主模型出错 / 10 秒不响应 → 通义千问接上；
 *           两家都不可用 → 固定离线回复，这时课表、待办、勾选照常。
 *
 * 证据（设了 GSD_EVIDENCE_DIR 时写，见 scripts/chat-evidence.mjs）只记计数、字数、耗时和对错，不记任何内容。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_CONFIG, ELAINA, type ChatStreamEvent, type ProviderId } from '@shared/chat'
import type { Recognition } from '@shared/timetable-import'
import { ChatService } from '../app/main/chat'
import { addMessage, setSummary } from '../app/main/db/chat'
import { LlmClient } from '../app/main/llm/client'
import { FakeOpenAi } from '../app/main/llm/fake-server'
import { makeVlm } from '../app/main/llm/vlm'
import { ImportService } from '../app/main/timetable-import'
import { getDay } from '../app/main/db/timetable'
import { writeEvidence } from './helpers/evidence'
import { THU, todoEnv, type TodoEnv } from './helpers/todo-env'

let fake: FakeOpenAi
beforeAll(async () => {
  fake = new FakeOpenAi()
  await fake.start()
})
afterAll(() => fake.close())
afterEach(() => fake.reset())

let env: TodoEnv | null = null
afterEach(() => {
  env?.close()
  env = null
})

const KEYS: Record<ProviderId, string> = { deepseek: 'sk-fake-deepseek-000001', qwen: 'sk-fake-qwen-000001' }

function client(opts: { firstTokenTimeoutMs?: number } = {}) {
  return new LlmClient({
    getConfig: () => ({ deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') }, qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') } }),
    getKey: (p) => KEYS[p],
    ...opts,
  })
}

function chatEnv(opts: { firstTokenTimeoutMs?: number } = {}) {
  env = todoEnv()
  env.at(THU, '15:58')
  const events: ChatStreamEvent[] = []
  const llm = client(opts)
  const chat = new ChatService({ db: env.db, llm, todo: env.todo, push: (e) => events.push(e), clock: env.clock })
  return { env, chat, events, llm }
}

const mark = (i: number) => `历史暗号${String(i).padStart(3, '0')}`
const marksIn = (s: string, upTo: number) => Array.from({ length: upTo }, (_, k) => k + 1).filter((i) => s.includes(mark(i)))
const hasImage = (body: unknown) => JSON.stringify(body).includes('"image_url"')

describe('SPEC-0-3：发给模型的只有当次要用的文字', () => {
  it('聊天：60 轮历史 + 摘要 → 请求里只有最近 20 轮、没有图片；摘要请求只带刚挤出去的几轮', async () => {
    const { env, chat } = chatEnv()
    // 灌 60 轮带编号暗号的历史；前 40 轮已经进了摘要
    let upto = 0
    for (let i = 1; i <= 60; i++) {
      addMessage(env.db, { persona: 'elaina', role: 'user', content: `${mark(i)} 用户说的话`, at: i })
      const a = addMessage(env.db, { persona: 'elaina', role: 'assistant', content: `回答 ${mark(i)}`, at: i })
      if (i === 40) upto = a.id
    }
    setSummary(env.db, 'elaina', { uptoId: upto, content: '（摘要）用户最近在准备期中考试', updatedAt: 1 })

    chat.send('第 61 句')
    await chat.idle()
    const req1 = fake.requests.filter((r) => r.body.stream === true)
    expect(req1).toHaveLength(1)
    const body1 = JSON.stringify(req1[0].body)
    const seen1 = marksIn(body1, 60)
    // 摘要之后有第 41–60 轮 + 这一句 = 21 轮，留最近 20 轮：第 42–60 轮 + 第 61 句
    expect(seen1).toEqual(Array.from({ length: 19 }, (_, k) => k + 42))
    expect(body1).toContain('用户最近在准备期中考试')
    expect(hasImage(req1[0].body)).toBe(false)
    expect(fake.requests.filter((r) => r.body.stream === false)).toHaveLength(0) // 挤出去的只有 1 轮，还不做摘要

    // 再说 3 句：第 41–44 轮被挤出最近 20 轮、攒够 4 轮 → 一次摘要请求，只带这 4 轮
    for (const t of ['第 62 句', '第 63 句', '第 64 句']) {
      chat.send(t)
      await chat.idle()
    }
    const summaries = fake.requests.filter((r) => r.body.stream === false)
    expect(summaries).toHaveLength(1)
    const sumBody = JSON.stringify(summaries[0].body)
    expect(marksIn(sumBody, 60)).toEqual([41, 42, 43, 44])
    expect(hasImage(summaries[0].body)).toBe(false)

    const chats = fake.requests.filter((r) => r.body.stream === true)
    writeEvidence('spec_0_3_chat.json', {
      spec: 'SPEC-0-3',
      case: '聊天记录 60 轮（前 40 轮已在摘要里）后再聊 4 句',
      history: { rounds: 60, summarizedRounds: 40 },
      chatRequests: chats.map((r) => {
        const b = JSON.stringify(r.body)
        const seen = marksIn(b, 60)
        return { messages: (r.body.messages as unknown[]).length, chars: b.length, historyRoundsSent: seen.length, oldestRoundSent: seen[0] ?? null, hasImage: hasImage(r.body) }
      }),
      summaryRequests: summaries.map((r) => {
        const seen = marksIn(JSON.stringify(r.body), 60)
        return { roundsSent: seen.length, rounds: `${seen[0]}-${seen.at(-1)}`, hasImage: hasImage(r.body) }
      }),
      checks: {
        noImageInChat: chats.every((r) => !hasImage(r.body)),
        atMost20RoundsPerRequest: chats.every((r) => marksIn(JSON.stringify(r.body), 60).length <= 20),
        summarizedRoundsNeverResent: chats.every((r) => marksIn(JSON.stringify(r.body), 40).length === 0),
        summaryOnlyNewlyDropped: marksIn(sumBody, 60).join() === '41,42,43,44',
      },
    })
  })

  it('课表导入：AI 核验关着 → 0 个请求；打开并同意 → 只发 1 张图，不带聊天内容', async () => {
    const { env } = chatEnv()
    addMessage(env.db, { persona: 'elaina', role: 'user', content: mark(1), at: 1 })
    const FIX = join(__dirname, 'fixtures', 'timetable-import')
    const rec: Recognition = JSON.parse(readFileSync(join(FIX, 'grid.rec.json'), 'utf8'))
    const dir = mkdtempSync(join(tmpdir(), 'gsd-spec03-'))
    try {
      const svc = new ImportService({
        db: env.db,
        dir,
        recognize: async ({ workDir }) => {
          writeFileSync(join(workDir, 'normalized.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
          return { ...rec, image: { ...rec.image, file: 'normalized.jpg' } }
        },
      })
      svc.setVlm(makeVlm(client()))
      const off = await svc.recognize({ path: join(FIX, 'grid.png') })
      const offRequests = fake.requests.length
      svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
      const on = await svc.recognize({ path: join(FIX, 'grid.png') })
      const onRequests = fake.requests.length
      const imgs = fake.requests.map((r) => (JSON.stringify(r.body).match(/"type":"image_url"/g) ?? []).length)
      expect(off.ok && off.ai.state).toBe('off')
      expect(offRequests).toBe(0)
      expect(on.ok && on.ai.state).toBe('done')
      expect(onRequests).toBe(1)
      expect(imgs).toEqual([1])
      expect(JSON.stringify(fake.requests[0].body)).not.toContain(mark(1))
      writeEvidence('spec_0_3_import.json', {
        spec: 'SPEC-0-3 / SPEC-TT-7',
        aiCheckOff: { requests: offRequests },
        aiCheckOnAfterConsent: { requests: onRequests, imagesPerRequest: imgs, provider: fake.requests[0].provider, model: fake.requests[0].body.model, containsChat: false },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('SPEC-AI-5：主模型不可用时切换或提示，日程不受影响', () => {
  it('主模型 10 秒不响应 → 第 10 秒切到通义千问（真的等 10 秒）', async () => {
    const { chat, events } = chatEnv()
    fake.set('deepseek', { mode: 'hang' })
    fake.set('qwen', { mode: 'ok', reply: '我在，刚才那条线路卡住了。' })
    const t0 = Date.now()
    chat.send('在吗')
    await chat.idle()
    const ms = Date.now() - t0
    const done = events.at(-1) as Extract<ChatStreamEvent, { kind: 'done' }>
    expect(done).toMatchObject({ switched: true, offline: null, message: { model: 'qwen-plus' } })
    expect(ms).toBeGreaterThanOrEqual(10_000)
    expect(ms).toBeLessThan(13_000)
    timeline.push({ case: '主模型不响应', switched: true, offline: null, switchAfterMs: ms, replyModel: 'qwen-plus' })
  }, 20_000)

  it('主模型出错（500）→ 马上换通义千问；两家都不可用 → 离线回复，课表、待办、勾选照常', async () => {
    const { env, chat, events } = chatEnv()
    fake.set('deepseek', { mode: 'error', status: 500 })
    let t0 = Date.now()
    chat.send('你好')
    await chat.idle()
    const a = events.at(-1) as Extract<ChatStreamEvent, { kind: 'done' }>
    expect(a).toMatchObject({ switched: true, offline: null })
    timeline.push({ case: '主模型出错 500', switched: true, offline: null, switchAfterMs: Date.now() - t0, replyModel: a.message?.model ?? null })

    fake.set('qwen', { mode: 'error', status: 503 })
    t0 = Date.now()
    chat.send('还在吗')
    await chat.idle()
    const b = events.at(-1) as Extract<ChatStreamEvent, { kind: 'done' }>
    expect(b).toMatchObject({ switched: false, offline: 'unreachable', message: { content: ELAINA.offline, status: 'offline' } })
    timeline.push({ case: '两家都出错', switched: false, offline: 'unreachable', switchAfterMs: Date.now() - t0, replyModel: null })

    // 模型都不可用时，日程照常：查今天的课、录任务、勾选（全在本机，不联网）
    const courses = getDay(env.db, THU).courses.length
    env.todo.saveTask({ title: '背单词', kind: 'flexible', estimateMin: 30 })
    const block = env.todo.today().blocks.find((x) => x.title === '背单词')!
    const checked = env.todo.check(block.id)
    expect(courses).toBe(3)
    expect(checked).toBeTruthy()
    expect(env.todo.today().blocks.find((x) => x.id === block.id)?.status).toBe('done')
    writeEvidence('spec_ai_5.json', {
      spec: 'SPEC-AI-5',
      note: '本机假接口模拟主模型不响应 / 出错、两家都不可用；首字超时用默认的 10 秒',
      timeline,
      scheduleWhileOffline: { todayCourses: courses, taskSaved: true, blockChecked: true },
    })
  })
})

const timeline: { case: string; switched: boolean; offline: string | null; switchAfterMs: number; replyModel: string | null }[] = []
