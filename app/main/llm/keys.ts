/**
 * 模型密钥的保存（9 号分支）：用 Electron safeStorage 加密（macOS 钥匙串、Windows DPAPI），
 * 存在 userData/model-keys.json：{ "deepseek": { "key": "<加密后的 base64>", "origin": "https://api.deepseek.com" }, "qwen": … }。
 *
 * - 不进 settings 表、不进日志、不进仓库；页面只能写和清除，只能知道「有没有」，拿不到密钥的任何一部分。
 * - 加密不可用（比如 Linux 没有钥匙串）时不让保存，不退回明文。
 * - 解密后的密钥只给 LlmClient 发请求时用（get），这个类没有别的出口。
 * - 密钥跟着接口地址走（12-22）：保存时记下当时的地址是哪个源（协议 + 主机 + 端口），以后只有要发往同一个源时才给。
 *   地址被改到别的服务器，这把密钥就当作没填，不会被发过去；地址改回来又能用。
 *   旧格式（一家一个字符串，没记源）当作是给默认地址填的。
 *
 * 这个文件不引用 electron：加解密从参数进来（正式环境是 safeStorage，测试里是假的）。
 */
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { DEFAULT_MODEL_CONFIG, PROVIDERS, checkApiKey, originOf, type ProviderId } from '@shared/chat'
import type { Logger } from '../log/logger'

export interface Cipher {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

/** 文件里的一项 */
interface Entry {
  /** 加密后的 base64 */
  key: string
  /** 这把密钥是给哪个源填的 */
  origin: string
}

export class KeyStore {
  /** 解密好的密钥和它的源；null = 这一家没有存。密钥解不开时 key 是 null */
  private cache = new Map<ProviderId, { key: string | null; origin: string } | null>()

  constructor(private opts: { file: string; cipher: Cipher; log?: Logger }) {}

  encryptionAvailable(): boolean {
    try {
      return this.opts.cipher.available()
    } catch {
      return false
    }
  }

  private readFile(): Partial<Record<ProviderId, Entry>> {
    if (!existsSync(this.opts.file)) return {}
    try {
      const o = JSON.parse(readFileSync(this.opts.file, 'utf8')) as Record<string, unknown>
      const out: Partial<Record<ProviderId, Entry>> = {}
      for (const p of PROVIDERS) {
        const v = o[p]
        // 旧格式没记源：当作是给默认地址填的
        if (typeof v === 'string') out[p] = { key: v, origin: originOf(DEFAULT_MODEL_CONFIG[p].baseUrl) }
        else if (v && typeof v === 'object') {
          const e = v as Record<string, unknown>
          if (typeof e.key === 'string' && typeof e.origin === 'string' && e.origin) out[p] = { key: e.key, origin: e.origin }
        }
      }
      return out
    } catch {
      this.opts.log?.warn('keys', '密钥文件读不出来，当作没有密钥')
      return {}
    }
  }

  private writeFile(data: Partial<Record<ProviderId, Entry>>): void {
    const tmp = `${this.opts.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.opts.file)
    try {
      chmodSync(this.opts.file, 0o600)
    } catch {
      // Windows 上没有这套权限，靠 DPAPI
    }
  }

  /** 有没有能发给这个源的密钥 */
  has(p: ProviderId, origin: string): boolean {
    return this.get(p, origin) !== null
  }

  /** origins：两家现在的接口地址各是哪个源（modelOrigins） */
  status(origins: Record<ProviderId, string>): Record<ProviderId, boolean> {
    return { deepseek: this.has('deepseek', origins.deepseek), qwen: this.has('qwen', origins.qwen) }
  }

  private load(p: ProviderId): { key: string | null; origin: string } | null {
    if (this.cache.has(p)) return this.cache.get(p) ?? null
    const e = this.readFile()[p]
    let loaded: { key: string | null; origin: string } | null = null
    if (e) {
      let key: string | null = null
      try {
        key = this.opts.cipher.decrypt(Buffer.from(e.key, 'base64'))
      } catch {
        // 换了电脑、换了系统用户，钥匙串里的密钥对不上：当作没填，让用户重新填
        this.opts.log?.warn('keys', '密钥解不开，当作没填', { provider: p })
      }
      loaded = { key, origin: e.origin }
    }
    this.cache.set(p, loaded)
    return loaded
  }

  /**
   * 解密好的密钥（只给模型调用层用）。origin 是这次请求要发往的源：和保存时的源一样才给，
   * 没有、解不开、源对不上都是 null。
   */
  get(p: ProviderId, origin: string): string | null {
    const e = this.load(p)
    return e && origin !== '' && e.origin === origin ? e.key : null
  }

  /** 保存（覆盖）一家的密钥，记下它是给哪个源填的；格式不对或加密不可用就抛错 */
  set(p: ProviderId, key: unknown, origin: string): void {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    const problem = checkApiKey(key)
    if (problem) throw new Error(problem)
    if (!origin) throw new Error('接口地址不对，没有保存密钥')
    if (!this.encryptionAvailable()) throw new Error('这台电脑上不能加密保存密钥（系统钥匙串不可用），没有保存')
    const k = (key as string).trim()
    const data = this.readFile()
    data[p] = { key: this.opts.cipher.encrypt(k).toString('base64'), origin }
    this.writeFile(data)
    this.cache.set(p, { key: k, origin })
    this.opts.log?.info('keys', '密钥已保存', { provider: p })
  }

  clear(p: ProviderId): void {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    const data = this.readFile()
    delete data[p]
    this.writeFile(data)
    this.cache.set(p, null)
    this.opts.log?.info('keys', '密钥已清除', { provider: p })
  }
}

/** 只在内存里的密钥（启动验证用假接口时） */
export function memoryKeys(keys: Partial<Record<ProviderId, string>>): Pick<KeyStore, 'get' | 'has' | 'status'> {
  const get = (p: ProviderId) => keys[p] ?? null
  return { get, has: (p) => get(p) !== null, status: () => ({ deepseek: get('deepseek') !== null, qwen: get('qwen') !== null }) }
}
