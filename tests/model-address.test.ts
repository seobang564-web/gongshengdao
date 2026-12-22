/**
 * 接口地址和密钥（项目报告 3.4 节）：页面里要是有恶意脚本，它会把模型地址改成别人的服务器。
 * - 换服务器要用户确认（正式环境是系统对话框，这里用假的确认函数）；没人确认就不改；
 * - 就算换成了，原来的密钥也不会发到新地址：它只发给保存时的那个服务器。
 * 两个本机假接口：official 当作原来的服务器，other 当作别人的服务器（真的 HTTP，看它们各自收到了什么）。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MODEL_CONFIG, MODEL_CONFIG_KEY, originOf, type ModelConfig } from '@shared/chat'
import { MIGRATIONS, migrate, openDb, type Db } from '../app/main/db'
import { setSetting } from '../app/main/db/settings'
import { LlmClient } from '../app/main/llm/client'
import { FakeOpenAi } from '../app/main/llm/fake-server'
import { KeyStore, type Cipher } from '../app/main/llm/keys'
import { ModelService, readModelConfig, type AddressChange } from '../app/main/llm/models'

const cipher: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a).reverse()),
  decrypt: (b) => Buffer.from([...b].reverse().map((x) => x ^ 0x5a)).toString('utf8'),
}
const OLD_KEY = 'sk-old-key-for-the-official-server-0001'
const NEW_KEY = 'sk-new-key-for-the-other-server-0002'

let official: FakeOpenAi
let other: FakeOpenAi
let dir: string
let db: Db
let keys: KeyStore
let llm: LlmClient

beforeAll(async () => {
  official = new FakeOpenAi()
  other = new FakeOpenAi()
  await Promise.all([official.start(), other.start()])
})
afterAll(async () => {
  await Promise.all([official.close(), other.close()])
})
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsd-addr-'))
  db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  // 开始时两家都指向 official（等于用户早就确认过的地址），DeepSeek 的密钥是给它填的
  setSetting(db, MODEL_CONFIG_KEY, at(official))
  keys = new KeyStore({ file: join(dir, 'model-keys.json'), cipher })
  keys.set('deepseek', OLD_KEY, originOf(official.baseUrl('deepseek')))
  // 和 index.ts 里一样的接法：密钥按这次要发往的地址去取
  llm = new LlmClient({
    getConfig: () => readModelConfig(db),
    getKey: (p, baseUrl) => keys.get(p, originOf(baseUrl)),
    firstTokenTimeoutMs: 800,
    stallTimeoutMs: 800,
    totalTimeoutMs: 5000,
  })
})
afterEach(() => {
  official.reset()
  other.reset()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** 两家都指向同一个假接口时的配置 */
function at(server: FakeOpenAi, extra: Partial<ModelConfig['deepseek']> = {}): ModelConfig {
  return {
    deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: server.baseUrl('deepseek'), ...extra },
    qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: official.baseUrl('qwen') },
  }
}
function service(confirmAddress?: (c: AddressChange) => Promise<boolean>, onKeysChanged?: () => void) {
  return new ModelService({ db, keys, llm, latencyFile: null, confirmAddress, onKeysChanged })
}
const ask = () => llm.chat({ purpose: 'test', providers: ['deepseek'], messages: [{ role: 'user', content: '在吗' }] })
/** 一个假接口收到的所有密钥 */
const got = (server: FakeOpenAi) => server.requests.map((r) => String(r.headers.authorization))

describe('换服务器要确认', () => {
  it('没有人能确认（没接确认函数）就不改', async () => {
    await expect(service().setConfig(at(other))).rejects.toThrow(/没有改/)
    expect(readModelConfig(db)).toEqual(at(official))
  })

  it('点了取消就不改；问的是哪一家、从哪改到哪', async () => {
    const confirm = vi.fn(async () => false)
    await expect(service(confirm).setConfig(at(other))).rejects.toThrow(/DeepSeek的接口地址没有改/)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith({ provider: 'deepseek', from: official.baseUrl('deepseek'), to: other.baseUrl('deepseek') })
    expect(readModelConfig(db)).toEqual(at(official))
    // 密钥还是只发给原来的服务器
    expect((await ask()).ok).toBe(true)
    expect(got(official)).toEqual([`Bearer ${OLD_KEY}`])
    expect(other.requests).toHaveLength(0)
  })

  it('确认函数返回的不是 true（比如出错返回了别的）也不改', async () => {
    const svc = service((async () => 'yes') as unknown as (c: AddressChange) => Promise<boolean>)
    await expect(svc.setConfig(at(other))).rejects.toThrow(/没有改/)
    expect(readModelConfig(db)).toEqual(at(official))
  })

  it('两家一起换，一家没确认就都不改', async () => {
    const confirm = vi.fn(async (c: AddressChange) => c.provider === 'deepseek')
    const both: ModelConfig = { deepseek: at(other).deepseek, qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: other.baseUrl('qwen') } }
    await expect(service(confirm).setConfig(both)).rejects.toThrow(/通义千问的接口地址没有改/)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(readModelConfig(db)).toEqual(at(official))
  })

  it('一次只问一个：上一次还在等确认时，再改直接拒绝', async () => {
    let answer: (ok: boolean) => void = () => {}
    const confirm = vi.fn(() => new Promise<boolean>((r) => (answer = r)))
    const svc = service(confirm)
    const first = svc.setConfig(at(other))
    await expect(svc.setConfig(at(other))).rejects.toThrow(/还在等确认/)
    expect(confirm).toHaveBeenCalledTimes(1)
    answer(false)
    await expect(first).rejects.toThrow(/没有改/)
    // 答完以后可以再问
    const again = svc.setConfig(at(other))
    answer(true)
    expect((await again).config.deepseek.baseUrl).toBe(other.baseUrl('deepseek'))
  })

  it('没换服务器不用确认：改模型名、改路径、改回默认地址', async () => {
    const confirm = vi.fn(async () => false)
    const svc = service(confirm)
    await svc.setConfig(at(official, { model: 'deepseek-v9' }))
    await svc.setConfig(at(official, { baseUrl: `${official.baseUrl('deepseek')}/v2` }))
    expect(readModelConfig(db).deepseek.baseUrl).toBe(`${official.baseUrl('deepseek')}/v2`)
    const v = await svc.setConfig(DEFAULT_MODEL_CONFIG)
    expect(v.config).toEqual(DEFAULT_MODEL_CONFIG)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('不合法的地址在问之前就被拒绝', async () => {
    const confirm = vi.fn(async () => true)
    await expect(service(confirm).setConfig(at(official, { baseUrl: 'http://other.example/v1' }))).rejects.toThrow(/https/)
    expect(confirm).not.toHaveBeenCalled()
  })
})

describe('换成了，密钥也不跟过去', () => {
  it('原来的密钥不会发到新地址：那一家变回「未设置」，请求根本不发', async () => {
    const changed = vi.fn()
    const svc = service(async () => true, changed)
    expect(svc.view().hasKey.deepseek).toBe(true)
    const v = await svc.setConfig(at(other))
    expect(v.config.deepseek.baseUrl).toBe(other.baseUrl('deepseek'))
    expect(v.hasKey.deepseek).toBe(false)
    expect(changed).toHaveBeenCalledTimes(1) // 课表 AI 核验要跟着重新判断有没有密钥
    expect(llm.hasKey('deepseek')).toBe(false)
    const r = await ask()
    expect(r.ok).toBe(false)
    expect(r.attempts.map((a) => a.outcome)).toEqual(['no_key'])
    expect(other.requests).toHaveLength(0)
    expect(official.requests).toHaveLength(0)
  })

  it('在新地址重新填的密钥只发给新地址，原来的那把哪里都不再出现', async () => {
    const svc = service(async () => true)
    await svc.setConfig(at(other))
    expect(svc.setKey('deepseek', NEW_KEY).hasKey.deepseek).toBe(true)
    expect((await ask()).ok).toBe(true)
    expect(got(other)).toEqual([`Bearer ${NEW_KEY}`])
    expect(JSON.stringify(other.requests)).not.toContain(OLD_KEY)
    // 地址换回去：新密钥是给 other 填的，official 拿不到
    const back = await svc.setConfig(at(official))
    expect(back.hasKey.deepseek).toBe(false)
    expect((await ask()).ok).toBe(false)
    expect(official.requests).toHaveLength(0)
  })

  it('没有重填过的话，地址换回原来的服务器，原来的密钥又能用', async () => {
    const svc = service(async () => true)
    await svc.setConfig(at(other))
    expect((await svc.setConfig(at(official))).hasKey.deepseek).toBe(true)
    expect((await ask()).ok).toBe(true)
    expect(got(official)).toEqual([`Bearer ${OLD_KEY}`])
    expect(other.requests).toHaveLength(0)
  })

  it('绕过设置页直接改库里的地址，密钥也不会发过去', async () => {
    setSetting(db, MODEL_CONFIG_KEY, at(other))
    expect(service().view().hasKey.deepseek).toBe(false)
    expect((await ask()).ok).toBe(false)
    expect(other.requests).toHaveLength(0)
  })
})
