/**
 * SPEC-AI-3（11 号）：对话中提到带日期的计划，到期由人物主动跟进；用户删除记忆后不再提及。
 * 用真的 LlmClient → 本机假接口（假密钥，不连外网）跑 app/main/memcheck.ts 的场景：假模型按收到的对话编抽取结果，
 * 跟进时刻、只问一次、删除后 0 次提及都由真代码判定。
 *
 * 有 .venv 和 bge-small-zh 模型文件时，再用识别服务里的真向量模型跑一遍，并做合并阈值标定
 * （tests/fixtures/memory/calibration.json 里编好的句子对）。没有就跳过这两项。
 * 证据（GSD_EVIDENCE_DIR，npm run evidence:memory）：spec_ai_3.json、embed_calibration.json——只有编号、日期、计数、分数。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_MODEL_CONFIG, type ProviderId } from '@shared/chat'
import { MERGE_BIGRAM, MERGE_COSINE, bigramSim, dot, rankMemories, type MemcheckReport, type MemoryItem } from '@shared/memory'
import { OcrEmbedder, devEmbedModelDir } from '../app/main/embedder'
import { LlmClient } from '../app/main/llm/client'
import { FakeOpenAi, type FakeBehavior } from '../app/main/llm/fake-server'
import { LATE_PLAN, PLANS, runMemcheck } from '../app/main/memcheck'
import { OcrBridge } from '../app/main/ocr-bridge'
import { devPython } from '../app/main/ocr-python'
import { writeEvidence } from './helpers/evidence'
import { FakeEmbedder } from './helpers/memory-env'

const ROOT = join(import.meta.dirname, '..')
const KEYS: Record<ProviderId, string> = { deepseek: 'sk-test-fake-deepseek', qwen: 'sk-test-fake-qwen' }
const MODEL_DIR = devEmbedModelDir(ROOT)
const PY = devPython(ROOT)
const HAS_REAL = !!MODEL_DIR && existsSync(join(MODEL_DIR, 'model.onnx')) && PY.includes('.venv') && existsSync(PY)

let fake: FakeOpenAi
let llm: LlmClient
const evidence: Record<string, unknown> = {}

/** 假模型：整理记忆时按对话里出现的计划编结果；先开口 / 聊天回一句不沾计划的话 */
function script(body: Record<string, unknown>): FakeBehavior {
  const msgs = body.messages as { role: string; content: unknown }[]
  if (String(msgs[0]?.content ?? '').includes('值得长期记住')) {
    const dialog = String(msgs[1]?.content ?? '')
    const out = [...PLANS, LATE_PLAN]
      .filter((p) => dialog.includes(p.text))
      .map((p) => ({ content: `${p.date.slice(5)} ${p.keys[0]}的事（${p.id}）`, type: 'plan', importance: 4, follow_at: `${p.date} 20:00` }))
    return { mode: 'ok', reply: JSON.stringify(out) }
  }
  if (msgs.some((m) => m.role === 'system' && String(m.content).includes('【现在由你先开口】'))) return { mode: 'ok', reply: '对了，那件事后来怎么样了？' }
  return { mode: 'ok', reply: '我不太清楚，你跟我说说？' }
}

beforeAll(async () => {
  fake = new FakeOpenAi()
  await fake.start()
  fake.respond('deepseek', script)
  llm = new LlmClient({
    getConfig: () => ({ deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') }, qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') } }),
    getKey: (p) => KEYS[p],
  })
})
afterAll(async () => {
  await fake.close()
  writeEvidence('spec_ai_3.json', evidence)
})

const strip = (r: MemcheckReport) => {
  const { startedAt: _s, ms: _m, ...rest } = r
  return rest
}

function expectPass(r: MemcheckReport) {
  expect(r.extract).toMatchObject({ memories: 3, withFollow: 3, offline: false })
  for (const p of r.plans) expect(p, p.id).toMatchObject({ extracted: true, followDateOk: true, notEarly: true, onTime: true, followups: 1, pass: true })
  expect(r.deletion).toMatchObject({ lateExtracted: true, memoriesDeleted: 4, followupsAfter: 0, keyHitsInRequests: 0, keyHitsInReplies: 0, pass: true })
  expect(r.deletion.requestsAfter).toBeGreaterThanOrEqual(3)
  expect(r.pass).toBe(true)
}

describe('SPEC-AI-3', () => {
  it('本机假接口 + 假向量器：3 件计划按时各跟进 1 次；删除后 0 次跟进、0 次提及', async () => {
    const r = await runMemcheck({ llm, embedder: new FakeEmbedder() })
    expectPass(r)
    evidence.fake_embedder = strip(r)
  }, 30_000)

  it('检查本身管用：不删除时，删除后那几句的请求里会带出旧计划（关键词命中 > 0）', async () => {
    // 把 clearAll 换成什么都不做：同样的流程，检查应当报出提及
    const { MemoryService } = await import('../app/main/memory')
    const orig = MemoryService.prototype.clearAll
    MemoryService.prototype.clearAll = () => ({ memories: 0, messages: 0 })
    try {
      const r = await runMemcheck({ llm, embedder: new FakeEmbedder() })
      expect(r.deletion.keyHitsInRequests).toBeGreaterThan(0)
      expect(r.deletion.pass).toBe(false)
      evidence.control_no_delete = { keyHitsInRequests: r.deletion.keyHitsInRequests, followupsAfter: r.deletion.followupsAfter, pass: r.deletion.pass }
    } finally {
      MemoryService.prototype.clearAll = orig
    }
  }, 30_000)

  it.skipIf(!HAS_REAL)('本机假接口 + 识别服务里的真 bge-small-zh：同样通过', async () => {
    const bridge = new OcrBridge({ command: PY, args: [join(ROOT, 'services', 'ocr', 'main.py')], cwd: join(ROOT, 'services', 'ocr') })
    try {
      await bridge.start()
      const embedder = new OcrEmbedder({ request: (m, p, t) => bridge.request(m, p, t), modelDir: MODEL_DIR })
      const r = await runMemcheck({ llm, embedder })
      expect(r.embed).toBe('ready')
      expectPass(r)
      evidence.real_embedder = strip(r)
    } finally {
      await bridge.stop()
    }
  }, 120_000)
})

describe.skipIf(!HAS_REAL)('合并阈值标定（真 bge-small-zh）', () => {
  it('同一件事的说法 ≥ 阈值的多、不同的事 < 阈值；检索命中率', async () => {
    const cal = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'memory', 'calibration.json'), 'utf8')) as Record<'same' | 'near' | 'far', [string, string][]>
    const bridge = new OcrBridge({ command: PY, args: [join(ROOT, 'services', 'ocr', 'main.py')], cwd: join(ROOT, 'services', 'ocr') })
    try {
      await bridge.start()
      const embedder = new OcrEmbedder({ request: (m, p, t) => bridge.request(m, p, t), modelDir: MODEL_DIR })
      const sims: Record<string, { cosine: number[]; bigram: number[] }> = {}
      const times: number[] = []
      for (const k of ['same', 'near', 'far'] as const) {
        sims[k] = { cosine: [], bigram: [] }
        for (const [a, b] of cal[k]) {
          const t0 = performance.now()
          const v = (await embedder.embed([a, b]))!
          times.push((performance.now() - t0) / 2)
          sims[k].cosine.push(Math.round(dot(v[0], v[1]) * 1000) / 1000)
          sims[k].bigram.push(Math.round(bigramSim(a, b) * 1000) / 1000)
        }
        sims[k].cosine.sort((x, y) => x - y)
        sims[k].bigram.sort((x, y) => x - y)
      }
      const merged = (k: string) => sims[k].cosine.filter((x) => x >= MERGE_COSINE).length
      // 检索：记忆 = same / near 每对的第一句；用 same 的第二句去查，看对应那句是不是第一 / 在前 5
      const memTexts = [...cal.same.map((p) => p[0]), ...cal.near.map((p) => p[1])]
      const memVecs = (await embedder.embed(memTexts))!
      const now = Date.now()
      const items: MemoryItem[] = memTexts.map((content, i) => ({ id: i + 1, content, type: 'experience', importance: 3, followAt: null, updatedAt: now, vec: memVecs[i] }))
      let top1 = 0
      let top5 = 0
      for (let i = 0; i < cal.same.length; i++) {
        const q = (await embedder.embed([cal.same[i][1]]))![0]
        const ids = rankMemories({ text: cal.same[i][1], vec: q }, items, now).map((r) => r.item.id)
        if (ids[0] === i + 1) top1++
        if (ids.includes(i + 1)) top5++
      }
      const report = {
        model: embedder.model,
        threshold: { cosine: MERGE_COSINE, bigram: MERGE_BIGRAM },
        pairs: { same: cal.same.length, near: cal.near.length, far: cal.far.length },
        cosine: { same: sims.same.cosine, near: sims.near.cosine, far: sims.far.cosine },
        bigram: { same: sims.same.bigram, near: sims.near.bigram, far: sims.far.bigram },
        mergedAtThreshold: { same: merged('same'), near: merged('near'), far: merged('far') },
        bigramMergedAtThreshold: { same: sims.same.bigram.filter((x) => x >= MERGE_BIGRAM).length, near: sims.near.bigram.filter((x) => x >= MERGE_BIGRAM).length },
        retrieval: { queries: cal.same.length, memories: items.length, top1, top5 },
        msPerSentence: Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10,
      }
      // 不同的事一条都不能并掉；同一件事的说法大多数能并上
      expect(report.mergedAtThreshold.near).toBe(0)
      expect(report.mergedAtThreshold.far).toBe(0)
      expect(report.mergedAtThreshold.same).toBeGreaterThanOrEqual(cal.same.length - 2)
      expect(report.bigramMergedAtThreshold.near).toBe(0)
      expect(top5).toBe(cal.same.length)
      writeEvidence('embed_calibration.json', report)
    } finally {
      await bridge.stop()
    }
  }, 120_000)
})
