/**
 * 模型配置：默认的接口地址和模型名，整理和检查用户在设置页改的值。
 *
 * 默认值以 2026-12 的官方文档为准：
 * - DeepSeek：OpenAI 兼容地址 https://api.deepseek.com；deepseek-chat / deepseek-reasoner 已在 2026-07-24 停用，
 *   现在的名字是 deepseek-flash（V4.1 Flash）。
 * - 通义千问（阿里云百炼）：https://dashscope.aliyuncs.com/compatible-mode/v1（北京）；新版控制台可能给带业务空间 id 的
 *   专属地址，所以地址也能在设置页改。对话 qwen-plus，课表核验 qwen3-vl-plus。
 * 模型改名时用户在设置页改，或者改这里的默认值。
 */
import type { ModelConfig, ProviderId } from './types'

export const MODEL_CONFIG_KEY = 'model.config'

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', vlModel: 'qwen3-vl-plus' },
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/

/** 地址只接受 https；本机地址（测试、假接口）可以是 http */
export function checkBaseUrl(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return '接口地址不是合法的网址'
  }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return '接口地址要用 https://'
  if (u.username || u.password) return '接口地址里不能带用户名和密码'
  if (u.search || u.hash) return '接口地址里不能带 ? 或 #'
  return null
}

/**
 * 接口地址的「源」：协议 + 主机 + 端口（https://api.deepseek.com/v1 → https://api.deepseek.com）。
 * 密钥跟着它走：只发给填密钥时的那个源；源变了算换了服务器，要用户确认。地址不合法时是空串。
 */
export function originOf(baseUrl: string): string {
  try {
    const o = new URL(baseUrl).origin
    return o === 'null' ? '' : o
  } catch {
    return ''
  }
}

/** 两家现在的地址各是哪个源 */
export function modelOrigins(c: ModelConfig): Record<ProviderId, string> {
  return { deepseek: originOf(c.deepseek.baseUrl), qwen: originOf(c.qwen.baseUrl) }
}

export function checkModelName(name: string): string | null {
  return MODEL_NAME.test(name) ? null : '模型名只能有字母、数字和 . _ - : /'
}

const str = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\/+$/, '') : fallback)

/** 库里读出来的值 → 完整的配置（缺的、坏的用默认值） */
export function normalizeModelConfig(v: unknown): ModelConfig {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof ModelConfig, Record<string, unknown>>>
  const d = DEFAULT_MODEL_CONFIG
  const pick = (val: unknown, def: string, check: (s: string) => string | null) => {
    const s = str(val, def)
    return check(s) === null ? s : def
  }
  return {
    deepseek: {
      baseUrl: pick(o.deepseek?.baseUrl, d.deepseek.baseUrl, checkBaseUrl),
      model: pick(o.deepseek?.model, d.deepseek.model, checkModelName),
    },
    qwen: {
      baseUrl: pick(o.qwen?.baseUrl, d.qwen.baseUrl, checkBaseUrl),
      model: pick(o.qwen?.model, d.qwen.model, checkModelName),
      vlModel: pick(o.qwen?.vlModel, d.qwen.vlModel, checkModelName),
    },
  }
}

/** 设置页存之前检查：有问题抛错（中文原因），没问题返回整理好的配置 */
export function validateModelConfig(v: ModelConfig): ModelConfig {
  const errors: string[] = []
  const urls: [string, string][] = [
    ['DeepSeek', v?.deepseek?.baseUrl],
    ['通义千问', v?.qwen?.baseUrl],
  ]
  for (const [who, url] of urls) {
    const e = typeof url === 'string' ? checkBaseUrl(url.trim()) : '接口地址没填'
    if (e) errors.push(`${who}：${e}`)
  }
  const names: [string, string][] = [
    ['DeepSeek 模型名', v?.deepseek?.model],
    ['通义千问模型名', v?.qwen?.model],
    ['通义千问 VL 模型名', v?.qwen?.vlModel],
  ]
  for (const [who, name] of names) {
    const e = typeof name === 'string' ? checkModelName(name.trim()) : '没填'
    if (e) errors.push(`${who}：${e}`)
  }
  if (errors.length) throw new Error(errors.join('；'))
  return normalizeModelConfig(v)
}

/** 密钥的格式检查（不检查对不对，那要「测试连接」）：8–200 个可见字符，不能有空格 */
export function checkApiKey(key: unknown): string | null {
  if (typeof key !== 'string') return '密钥是空的'
  const k = key.trim()
  if (!k) return '密钥是空的'
  if (k.length < 8 || k.length > 200) return '密钥长度不对'
  if (!/^[\x21-\x7e]+$/.test(k)) return '密钥里有空格或别的字符，可能复制多了'
  return null
}
