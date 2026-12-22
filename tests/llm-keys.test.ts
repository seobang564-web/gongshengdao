import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkApiKey, checkBaseUrl, modelOrigins, normalizeModelConfig, originOf, validateModelConfig, DEFAULT_MODEL_CONFIG } from '@shared/chat'
import { KeyStore, type Cipher } from '../app/main/llm/keys'

/** 假加密：异或 + 反转，保证文件里看不到明文 */
const fakeCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a).reverse()),
  decrypt: (b) => Buffer.from([...b].reverse().map((x) => x ^ 0x5a)).toString('utf8'),
})

const KEY = 'sk-real-looking-key-0123456789'
/** 两家默认地址的源：密钥是给哪个服务器填的 */
const DS = 'https://api.deepseek.com'
const QW = 'https://dashscope.aliyuncs.com'
const ORIGINS = { deepseek: DS, qwen: QW }
const OTHER = 'https://other.example'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsd-keys-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('密钥保存', () => {
  it('加密写文件，文件里没有明文；新实例读回来一样', () => {
    const file = join(dir, 'model-keys.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    expect(ks.status(ORIGINS)).toEqual({ deepseek: false, qwen: false })
    ks.set('deepseek', `  ${KEY}  `, DS)
    expect(readFileSync(file, 'utf8')).not.toContain(KEY)
    expect(readFileSync(file, 'utf8')).not.toContain('sk-')
    const again = new KeyStore({ file, cipher: fakeCipher() })
    expect(again.get('deepseek', DS)).toBe(KEY)
    expect(again.status(ORIGINS)).toEqual({ deepseek: true, qwen: false })
  })

  it('清除只清那一家', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    ks.set('deepseek', KEY, DS)
    ks.set('qwen', KEY + 'q', QW)
    ks.clear('deepseek')
    expect(ks.status(ORIGINS)).toEqual({ deepseek: false, qwen: true })
    expect(new KeyStore({ file, cipher: fakeCipher() }).get('qwen', QW)).toBe(KEY + 'q')
  })

  it('加密不可用时不保存，也不写明文', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher(false) })
    expect(() => ks.set('deepseek', KEY, DS)).toThrow(/不能加密/)
    expect(existsSync(file)).toBe(false)
  })

  it('解不开（换了电脑）当作没填', () => {
    const file = join(dir, 'k.json')
    new KeyStore({ file, cipher: fakeCipher() }).set('qwen', KEY, QW)
    const broken: Cipher = { ...fakeCipher(), decrypt: () => { throw new Error('bad') } }
    expect(new KeyStore({ file, cipher: broken }).has('qwen', QW)).toBe(false)
  })

  it('格式检查：空、带空格、太短都不收', () => {
    const ks = new KeyStore({ file: join(dir, 'k.json'), cipher: fakeCipher() })
    expect(() => ks.set('deepseek', '', DS)).toThrow()
    expect(() => ks.set('deepseek', 'sk-ab cd-1234567', DS)).toThrow(/空格/)
    expect(() => ks.set('deepseek', 'short', DS)).toThrow(/长度/)
    expect(() => ks.set('nope' as 'qwen', KEY, DS)).toThrow()
    expect(checkApiKey(KEY)).toBeNull()
  })

  it('KeyStore 没有把密钥交给页面的方法：status 只有布尔值', () => {
    const ks = new KeyStore({ file: join(dir, 'k.json'), cipher: fakeCipher() })
    ks.set('deepseek', KEY, DS)
    expect(JSON.stringify(ks.status(ORIGINS))).not.toContain('sk-')
  })
})

describe('密钥跟着接口地址走', () => {
  it('只给保存时的那个服务器：换了服务器拿不到，换回来又能用', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    ks.set('deepseek', KEY, DS)
    expect(ks.get('deepseek', OTHER)).toBeNull()
    expect(ks.has('deepseek', OTHER)).toBe(false)
    expect(ks.status({ deepseek: OTHER, qwen: QW })).toEqual({ deepseek: false, qwen: false })
    expect(ks.get('deepseek', DS)).toBe(KEY)
    // 重新启动以后也一样（源记在文件里）
    const again = new KeyStore({ file, cipher: fakeCipher() })
    expect(again.get('deepseek', OTHER)).toBeNull()
    expect(again.get('deepseek', DS)).toBe(KEY)
  })

  it('给自定义地址填的密钥，默认地址也拿不到', () => {
    const ks = new KeyStore({ file: join(dir, 'k.json'), cipher: fakeCipher() })
    ks.set('qwen', KEY, OTHER)
    expect(ks.get('qwen', QW)).toBeNull()
    expect(ks.get('qwen', OTHER)).toBe(KEY)
  })

  it('旧格式的文件（没记源）当作是给默认地址填的；再保存时改成新格式', () => {
    const file = join(dir, 'k.json')
    const enc = (s: string) => fakeCipher().encrypt(s).toString('base64')
    writeFileSync(file, JSON.stringify({ deepseek: enc(KEY), qwen: enc(KEY + 'q') }))
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    expect(ks.get('deepseek', DS)).toBe(KEY)
    expect(ks.get('qwen', QW)).toBe(KEY + 'q')
    expect(ks.get('deepseek', OTHER)).toBeNull()
    expect(ks.get('qwen', DS)).toBeNull()
    ks.set('qwen', KEY + 'new', OTHER)
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { key: string; origin: string }>
    expect(saved.deepseek.origin).toBe(DS)
    expect(saved.qwen.origin).toBe(OTHER)
    expect(readFileSync(file, 'utf8')).not.toContain('sk-')
    expect(new KeyStore({ file, cipher: fakeCipher() }).get('deepseek', DS)).toBe(KEY)
  })

  it('没有源不保存也不给；文件里缺源的项当作没有', () => {
    const file = join(dir, 'k.json')
    const ks = new KeyStore({ file, cipher: fakeCipher() })
    expect(() => ks.set('deepseek', KEY, '')).toThrow(/接口地址/)
    expect(existsSync(file)).toBe(false)
    ks.set('deepseek', KEY, DS)
    expect(ks.get('deepseek', '')).toBeNull()
    writeFileSync(file, JSON.stringify({ deepseek: { key: fakeCipher().encrypt(KEY).toString('base64') }, qwen: { key: 1, origin: QW } }))
    expect(new KeyStore({ file, cipher: fakeCipher() }).status(ORIGINS)).toEqual({ deepseek: false, qwen: false })
  })

  it('源 = 协议 + 主机 + 端口：路径、大小写不算换服务器，别的都算', () => {
    expect(originOf('https://api.deepseek.com')).toBe(DS)
    expect(originOf('https://API.DeepSeek.com/v1/')).toBe(DS)
    expect(originOf('https://api.deepseek.com:443/beta')).toBe(DS)
    expect(modelOrigins(DEFAULT_MODEL_CONFIG)).toEqual(ORIGINS)
    for (const other of [
      'https://api.deepseek.com:8443',
      'http://api.deepseek.com',
      'https://api.deepseek.com.other.example',
      'https://api.deepseek.com@other.example/v1',
      'https://api-deepseek.com',
      'https://api.deepseek.com./v1',
    ]) {
      expect(originOf(other), other).not.toBe(DS)
    }
    expect(originOf('https://api.deepseek.com@other.example/v1')).toBe(OTHER)
    expect(originOf('不是网址')).toBe('')
    expect(originOf('file:///etc/hosts')).toBe('')
    expect(originOf('')).toBe('')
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
