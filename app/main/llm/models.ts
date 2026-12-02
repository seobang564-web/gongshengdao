/**
 * 设置 → 模型密钥 背后的服务（9 号分支）：模型名和地址（settings 表 model.config）、密钥（KeyStore，只进不出）、
 * 测试连接、首字耗时测试。
 * 这个文件不引用 electron。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_MODEL_CONFIG,
  MODEL_CONFIG_KEY,
  PROVIDERS,
  normalizeModelConfig,
  validateModelConfig,
  type LatencyReport,
  type ModelConfig,
  type ModelConfigView,
  type ModelTestResult,
  type ProviderId,
} from '@shared/chat'
import type { Db } from '../db'
import { getSetting, setSetting } from '../db/settings'
import type { Logger } from '../log/logger'
import { attemptText, type LlmClient } from './client'
import type { KeyStore } from './keys'
import { runLatency } from './latency'

export function readModelConfig(db: Db): ModelConfig {
  return normalizeModelConfig(getSetting(db, MODEL_CONFIG_KEY))
}

export interface ModelServiceOptions {
  db: Db
  keys: Pick<KeyStore, 'set' | 'clear' | 'status' | 'encryptionAvailable'>
  llm: Pick<LlmClient, 'chat' | 'firstTokenTimeoutMs'>
  /** 密钥变了（课表 AI 核验要重新接 / 断开） */
  onKeysChanged?: () => void
  /** 首字耗时测试的结果写到哪（开发版：仓库的 evidence/chat/latency.json）；null = 不能测 */
  latencyFile: string | null
  onLatencyProgress?: (done: number, total: number, lastMs: number | null) => void
  log?: Logger
}

export class ModelService {
  private latencyRunning = false

  constructor(private opts: ModelServiceOptions) {}

  view(): ModelConfigView {
    return {
      config: readModelConfig(this.opts.db),
      defaults: DEFAULT_MODEL_CONFIG,
      hasKey: this.opts.keys.status(),
      encryption: this.opts.keys.encryptionAvailable(),
      latencyTest: this.opts.latencyFile !== null,
    }
  }

  setConfig(config: ModelConfig): ModelConfigView {
    const c = validateModelConfig(config)
    setSetting(this.opts.db, MODEL_CONFIG_KEY, c)
    this.opts.log?.info('model', '模型设置已保存', { deepseek: c.deepseek.model, qwen: c.qwen.model, vl: c.qwen.vlModel })
    return this.view()
  }

  setKey(p: ProviderId, key: unknown): ModelConfigView {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    this.opts.keys.set(p, key)
    this.opts.onKeysChanged?.()
    return this.view()
  }

  clearKey(p: ProviderId): ModelConfigView {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    this.opts.keys.clear(p)
    this.opts.onKeysChanged?.()
    return this.view()
  }

  /** 测试连接：只问这一家，一句固定的话 */
  async test(p: ProviderId): Promise<ModelTestResult> {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    const r = await this.opts.llm.chat({
      purpose: 'test',
      providers: [p],
      maxTokens: 200, // 思考模型的思考也算 token，太小会一个字都不出（12-02 真测：设 10 时 DeepSeek 回了 0 个字）
      messages: [{ role: 'user', content: '这是连接测试，请只回复：OK' }],
    })
    const last = r.attempts[r.attempts.length - 1]
    return {
      ok: r.ok,
      model: last?.model ?? readModelConfig(this.opts.db)[p].model,
      firstTokenMs: r.firstTokenMs,
      totalMs: r.totalMs,
      error: r.ok ? null : last ? attemptText(last, this.opts.llm.firstTokenTimeoutMs) : '没有试',
    }
  }

  async latency(): Promise<LatencyReport> {
    const file = this.opts.latencyFile
    if (!file) throw new Error('首字耗时测试只在开发版里能用')
    if (this.latencyRunning) throw new Error('测试已经在跑了')
    this.latencyRunning = true
    try {
      const report = await runLatency(this.opts.llm, { onProgress: this.opts.onLatencyProgress })
      mkdirSync(dirname(file), { recursive: true })
      const full: LatencyReport = { ...report, file }
      // 文件里不写 file（本机绝对路径带用户名，证据进公开仓库）；页面上照样显示存到哪了
      writeFileSync(file, JSON.stringify({ spec: 'SPEC-AI-4', note: '连续 50 次聊天请求的首字耗时（只有模型名和耗时，不含内容）', ...report }, null, 2) + '\n', 'utf8')
      this.opts.log?.info('model', '首字耗时测试完成', {
        count: report.count,
        medianFirstTokenMs: report.medianFirstTokenMs,
        p90FirstTokenMs: report.p90FirstTokenMs,
        switched: report.switched,
        offline: report.offline,
        pass: report.pass,
      })
      return full
    } finally {
      this.latencyRunning = false
    }
  }
}
