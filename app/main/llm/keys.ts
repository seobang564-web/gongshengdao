/**
 * 模型密钥的保存（9 号分支）：用 Electron safeStorage 加密（macOS 钥匙串、Windows DPAPI），
 * 存在 userData/model-keys.json：{ "deepseek": "<加密后的 base64>", "qwen": "…" }。
 *
 * - 不进 settings 表、不进日志、不进仓库；页面只能写和清除，只能知道「有没有」，拿不到密钥的任何一部分。
 * - 加密不可用（比如 Linux 没有钥匙串）时不让保存，不退回明文。
 * - 解密后的密钥只给 LlmClient 发请求时用（getKey），这个类没有别的出口。
 *
 * 这个文件不引用 electron：加解密从参数进来（正式环境是 safeStorage，测试里是假的）。
 */
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { PROVIDERS, checkApiKey, type ProviderId } from '@shared/chat'
import type { Logger } from '../log/logger'

export interface Cipher {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export class KeyStore {
  private cache = new Map<ProviderId, string | null>()

  constructor(private opts: { file: string; cipher: Cipher; log?: Logger }) {}

  encryptionAvailable(): boolean {
    try {
      return this.opts.cipher.available()
    } catch {
      return false
    }
  }

  private readFile(): Partial<Record<ProviderId, string>> {
    if (!existsSync(this.opts.file)) return {}
    try {
      const o = JSON.parse(readFileSync(this.opts.file, 'utf8')) as Record<string, unknown>
      const out: Partial<Record<ProviderId, string>> = {}
      for (const p of PROVIDERS) if (typeof o[p] === 'string') out[p] = o[p] as string
      return out
    } catch {
      this.opts.log?.warn('keys', '密钥文件读不出来，当作没有密钥')
      return {}
    }
  }

  private writeFile(data: Partial<Record<ProviderId, string>>): void {
    const tmp = `${this.opts.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.opts.file)
    try {
      chmodSync(this.opts.file, 0o600)
    } catch {
      // Windows 上没有这套权限，靠 DPAPI
    }
  }

  has(p: ProviderId): boolean {
    return this.get(p) !== null
  }

  status(): Record<ProviderId, boolean> {
    return { deepseek: this.has('deepseek'), qwen: this.has('qwen') }
  }

  /** 解密好的密钥（只给模型调用层用）；没有或解不开是 null */
  get(p: ProviderId): string | null {
    if (this.cache.has(p)) return this.cache.get(p) ?? null
    const enc = this.readFile()[p]
    let key: string | null = null
    if (enc) {
      try {
        key = this.opts.cipher.decrypt(Buffer.from(enc, 'base64'))
      } catch {
        // 换了电脑、换了系统用户，钥匙串里的密钥对不上：当作没填，让用户重新填
        this.opts.log?.warn('keys', '密钥解不开，当作没填', { provider: p })
        key = null
      }
    }
    this.cache.set(p, key)
    return key
  }

  /** 保存（覆盖）一家的密钥；格式不对或加密不可用就抛错 */
  set(p: ProviderId, key: unknown): void {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    const problem = checkApiKey(key)
    if (problem) throw new Error(problem)
    if (!this.encryptionAvailable()) throw new Error('这台电脑上不能加密保存密钥（系统钥匙串不可用），没有保存')
    const k = (key as string).trim()
    const data = this.readFile()
    data[p] = this.opts.cipher.encrypt(k).toString('base64')
    this.writeFile(data)
    this.cache.set(p, k)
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
