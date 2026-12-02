/**
 * 课表 AI 核验 / 多模态兜底（9 号分支，SPEC-TT-4 多模态部分、TT-7）：
 * 真的 LlmClient + makeVlm + 本机假接口（假密钥），走 ImportService 的真实路径。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_CONFIG, type ProviderId } from '@shared/chat'
import { VLM_PROMPT, type Recognition } from '@shared/timetable-import'
import { MIGRATIONS, migrate, openDb } from '../app/main/db'
import { setTerm } from '../app/main/db/timetable'
import { LlmClient } from '../app/main/llm/client'
import { FakeOpenAi } from '../app/main/llm/fake-server'
import { makeVlm } from '../app/main/llm/vlm'
import { ImportService } from '../app/main/timetable-import'

const FIX = join(__dirname, 'fixtures', 'timetable-import')
const GRID = join(FIX, 'grid.png')
const gridRec = (): Recognition => JSON.parse(readFileSync(join(FIX, 'grid.rec.json'), 'utf8'))
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])

let fake: FakeOpenAi
beforeAll(async () => {
  fake = new FakeOpenAi()
  await fake.start()
})
afterAll(() => fake.close())
afterEach(() => fake.reset())

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})

function setup(rec: () => Recognition = gridRec, keys: Partial<Record<ProviderId, string>> = { qwen: 'sk-fake-qwen-key-0001' }) {
  const db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  setTerm(db, { date: '2026-09-07', week: 1 })
  const dir = mkdtempSync(join(tmpdir(), 'gsd-vlm-'))
  const llm = new LlmClient({
    getConfig: () => ({ deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') }, qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') } }),
    getKey: (p) => keys[p] ?? null,
  })
  const svc = new ImportService({
    db,
    dir,
    recognize: async ({ workDir }) => {
      writeFileSync(join(workDir, 'normalized.jpg'), JPEG)
      return { ...rec(), image: { ...rec().image, file: 'normalized.jpg' } }
    },
  })
  svc.setVlm(llm.hasKey('qwen') ? makeVlm(llm) : null)
  cleanup.push(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { svc }
}

const imagesIn = (body: Record<string, unknown>) =>
  (body.messages as { content: unknown }[]).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p: { type: string }) => p.type === 'image_url')

describe('课表 AI 核验（通义千问 VL）', () => {
  it('没同意：一个请求都不发（SPEC-0-3、TT-7）', async () => {
    const { svc } = setup()
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.ai).toEqual({ state: 'off' })
    expect(fake.requests).toHaveLength(0)
  })

  it('同意并打开：发一个请求给通义千问的 VL 模型，带这张图（data URL）和固定提示词；结果对比进草稿', async () => {
    const { svc } = setup()
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.ai).toEqual({ state: 'done' })
    expect(fake.requests).toHaveLength(1)
    const r = fake.requests[0]
    expect(r.provider).toBe('qwen')
    expect(r.body).toMatchObject({ model: 'qwen3-vl-plus', stream: false })
    const imgs = imagesIn(r.body) as { image_url: { url: string } }[]
    expect(imgs).toHaveLength(1)
    expect(imgs[0].image_url.url).toBe(`data:image/jpeg;base64,${JPEG.toString('base64')}`)
    expect(JSON.stringify(r.body)).toContain(JSON.stringify(VLM_PROMPT).slice(1, 30))
    // 对比进了草稿：每条都有 AI 的说法；假接口的「高等数学 周一 1-2 节」本地没有 → 只有 AI 认出
    if (!v.ok) throw new Error()
    expect(v.drafts.every((d) => d.ai)).toBe(true)
    expect(v.drafts.filter((d) => d.ai?.status === 'ai_only').map((d) => d.name)).toContain('高等数学')
    expect(v.drafts.filter((d) => d.ai?.status === 'local_only').length).toBeGreaterThan(5)
  })

  it('AI 出错（通义千问 500）：只用本地结果，提示原因', async () => {
    const { svc } = setup()
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    fake.set('qwen', { mode: 'error', status: 401, code: 'InvalidApiKey' })
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.ai.state).toBe('failed')
    expect(v.ok && 'message' in v.ai && v.ai.message).toMatch(/密钥不对/)
    expect(v.ok && v.drafts.length).toBeGreaterThan(10)
  })

  it('没填通义千问密钥：AI 核验打开了也是「还没接上」，不发请求', async () => {
    const { svc } = setup(gridRec, { deepseek: 'sk-only-deepseek-0001' })
    svc.setConfig({ aiCheck: true, aiConsentAt: 1 })
    const v = await svc.recognize({ path: GRID })
    expect(v.ok && v.ai).toEqual({ state: 'unavailable' })
    expect(fake.requests).toHaveLength(0)
  })
})

describe('「没认出来」时用 AI 识别（多模态兜底，SPEC-TT-4）', () => {
  const empty = (): Recognition => ({ ...gridRec(), method: 'cluster', cells: [], blocks: [], cards: [] })

  it('AI 核验关着：识别结果是 failed、没发请求；点「用 AI 识别」并同意 → 发一张图，结果 method = vlm 进核对页', async () => {
    const { svc } = setup(empty)
    const v = await svc.recognize({ path: GRID })
    if (!v.ok) throw new Error('应该进核对页')
    expect(v.method).toBe('failed')
    expect(fake.requests).toHaveLength(0)
    expect(await svc.aiRecognize(v.sessionId, false)).toMatchObject({ ok: false })
    expect(fake.requests).toHaveLength(0)
    const a = await svc.aiRecognize(v.sessionId, true)
    expect(a.ok && a.method).toBe('vlm')
    expect(a.ok && a.drafts.map((d) => d.name)).toEqual(['高等数学', '大学英语'])
    expect(a.ok && a.sessionId).toBe(v.sessionId)
    expect(fake.requests).toHaveLength(1)
    expect(imagesIn(fake.requests[0].body)).toHaveLength(1)
  })

  it('会话已经没了 / 没接 AI：给原因，不发请求', async () => {
    const { svc } = setup(empty, {})
    const v = await svc.recognize({ path: GRID })
    if (!v.ok) throw new Error()
    expect(await svc.aiRecognize(v.sessionId, true)).toMatchObject({ ok: false, message: expect.stringContaining('密钥') })
    svc.discard(v.sessionId)
    expect(await svc.aiRecognize(v.sessionId, true)).toMatchObject({ ok: false, message: expect.stringContaining('过期') })
    expect(fake.requests).toHaveLength(0)
  })
})
