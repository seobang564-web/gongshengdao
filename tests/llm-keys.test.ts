import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkApiKey, checkBaseUrl, normalizeModelConfig, validateModelConfig, DEFAULT_MODEL_CONFIG } from '@shared/chat'
import { KeyStore, type Cipher } from '../app/main/llm/keys'

/** 假加密：异或 + 反转，保证文件里看不到明文 */
const fakeCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a).reverse()),
  decrypt: (b) => Buffer.from([...b].reverse().map((x) => x ^ 0x5a)).toString('utf8'),
})

const KEY = 'sk-real-looking-key-0123456789'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsd-keys-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('密钥保存', () => {
  it('加密写文件，文件里没有明文；新实例读回来一样', () => {
    const file = join(dir, 'model-keys.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    expect(ks.status()).toEqual({ deepseek: false, qwen: false })
    ks.set('deepseek', `  ${KEY}  `)
    expect(readFileSync(file, 'utf8')).not.toContain(KEY)
    expect(readFileSync(file, 'utf8')).not.toContain('sk-')
    const again = new KeyStore({ file, cipher: fakeCipher() })
    expect(again.get('deepseek')).toBe(KEY)
    expect(again.status()).toEqual({ deepseek: true, qwen: false })
  })

  it('清除只清那一家', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    ks.set('deepseek', KEY)
    ks.set('qwen', KEY + 'q')
    ks.clear('deepseek')
    expect(ks.status()).toEqual({ deepseek: false, qwen: true })
    expect(new KeyStore({ file, cipher: fakeCipher() }).get('qwen')).toBe(KEY + 'q')
  })

  it('加密不可用时不保存，也不写明文', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher(false) })
    expect(() => ks.set('deepseek', KEY)).toThrow(/不能加密/)
    expect(existsSync(file)).toBe(false)
  })

  it('解不开（换了电脑）当作没填', () => {
    const file = join(dir, 'k.json')
    new KeyStore({ file, cipher: fakeCipher() }).set('qwen', KEY)
    const broken: Cipher = { ...fakeCipher(), decrypt: () => { throw new Error('bad') } }
    expect(new KeyStore({ file, cipher: broken }).has('qwen')).toBe(false)
  })

  it('格式检查：空、带空格、太短都不收', () => {
    const ks = new KeyStore({ file: join(dir, 'k.json'), cipher: fakeCipher() })
    expect(() => ks.set('deepseek', '')).toThrow()
    expect(() => ks.set('deepseek', 'sk-ab cd-1234567')).toThrow(/空格/)
    expect(() => ks.set('deepseek', 'short')).toThrow(/长度/)
    expect(() => ks.set('nope' as 'qwen', KEY)).toThrow()
    expect(checkApiKey(KEY)).toBeNull()
  })

  it('KeyStore 没有把密钥交给页面的方法：status 只有布尔值', () => {
    const ks = new KeyStore({ file: join(dir, 'k.json'), cipher: fakeCipher() })
    ks.set('deepseek', KEY)
    expect(JSON.stringify(ks.status())).not.toContain('sk-')
  })
})

describe('模型配置', () => {
  it('默认值、坏值回默认', () => {
    expect(normalizeModelConfig(undefined)).toEqual(DEFAULT_MODEL_CONFIG)
    const c = normalizeModelConfig({ deepseek: { baseUrl: 'ftp://x', model: 'deepseek-v4-pro' }, qwen: { baseUrl: 'https://x.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/' } })
    expect(c.deepseek).toEqual({ baseUrl: DEFAULT_MODEL_CONFIG.deepseek.baseUrl, model: 'deepseek-v4-pro' })
    expect(c.qwen.baseUrl).toBe('https://x.cn-beijing.maas.aliyuncs.com/compatible-mode/v1')
  })

  it('地址只收 https（本机可以 http），不收带用户名、问号的', () => {
    expect(checkBaseUrl('https://api.deepseek.com')).toBeNull()
    expect(checkBaseUrl('http://127.0.0.1:8080/deepseek')).toBeNull()
    expect(checkBaseUrl('http://api.deepseek.com')).toMatch(/https/)
    expect(checkBaseUrl('https://a:b@x.com')).not.toBeNull()
    expect(checkBaseUrl('https://x.com/?k=1')).not.toBeNull()
    expect(() => validateModelConfig({ ...DEFAULT_MODEL_CONFIG, deepseek: { baseUrl: 'x', model: '空格 名' } })).toThrow(/DeepSeek/)
  })
})
