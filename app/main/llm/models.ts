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
  PROVIDER_NAMES,
  modelOrigins,
  normalizeModelConfig,
  originOf,
  validateModelConfig,
  type LatencyReport,
  type ModelConfig,
  type ModelConfigView,
  type ModelTestResult,
  type ProviderId,
  type ToolcheckReport,
} from '@shared/chat'
import type { Db } from '../db'
import { getSetting, setSetting } from '../db/settings'
import type { Logger } from '../log/logger'
import { attemptText, type LlmClient } from './client'
import type { KeyStore } from './keys'
import { runLatency } from './latency'
import { runToolcheck } from '../toolcheck/run'

export function readModelConfig(db: Db): ModelConfig {
  return normalizeModelConfig(getSetting(db, MODEL_CONFIG_KEY))
}

/** 一家的接口地址要从 from 换到 to（换了服务器） */
export interface AddressChange {
  provider: ProviderId
  from: string
  to: string
}

export interface ModelServiceOptions {
  db: Db
  keys: Pick<KeyStore, 'set' | 'clear' | 'status' | 'encryptionAvailable'>
  /**
   * 接口地址要换到别的服务器时问用户，返回 true 才改。正式环境是系统对话框：页面里的脚本点不了。
   * 不给这个函数就一律不许换（在同一个服务器上改路径、改回默认地址不用问）。
   */
  confirmAddress?: (change: AddressChange) => Promise<boolean>
  llm: Pick<LlmClient, 'chat' | 'firstTokenTimeoutMs'>
  /** 密钥变了（课表 AI 核验要重新接 / 断开） */
  onKeysChanged?: () => void
  /** 首字耗时测试的结果写到哪（开发版：仓库的 evidence/chat/latency.json）；null = 不能测 */
  latencyFile: string | null
  onLatencyProgress?: (done: number, total: number, lastMs: number | null) => void
  /** 工具调用话术测试的结果写到哪（开发版：仓库的 evidence/chat_tools/real_run.json）；null = 不能测（10 号） */
  toolcheckFile?: string | null
  onToolcheckProgress?: (done: number, total: number) => void
  log?: Logger
}

export class ModelService {
  private latencyRunning = false
  private toolcheckRunning = false
  private confirming = false

  constructor(private opts: ModelServiceOptions) {}

  view(): ModelConfigView {
    return {
      config: readModelConfig(this.opts.db),
      defaults: DEFAULT_MODEL_CONFIG,
      hasKey: this.opts.keys.status(modelOrigins(readModelConfig(this.opts.db))),
      encryption: this.opts.keys.encryptionAvailable(),
      latencyTest: this.opts.latencyFile !== null,
      toolcheckTest: !!this.opts.toolcheckFile,
    }
  }

  /**
   * 存模型名和地址。地址换到别的服务器（源变了，又不是默认地址）要用户确认：以后的聊天内容会发到那里（12-22）。
   * 密钥不在这里动：它只发给保存时的那个源（KeyStore），地址换了就当作没填，要重新填。
   */
  async setConfig(config: ModelConfig): Promise<ModelConfigView> {
    const c = validateModelConfig(config)
    const old = readModelConfig(this.opts.db)
    const moved = PROVIDERS.filter((p) => {
      const to = originOf(c[p].baseUrl)
      return to !== originOf(old[p].baseUrl) && to !== originOf(DEFAULT_MODEL_CONFIG[p].baseUrl)
    })
    if (moved.length) {
      // 一次只问一个，免得页面里的脚本连着弹一串对话框
      if (this.confirming) throw new Error('上一次改接口地址还在等确认')
      this.confirming = true
      try {
        for (const p of moved) {
          const ok = (await this.opts.confirmAddress?.({ provider: p, from: old[p].baseUrl, to: c[p].baseUrl })) === true
          if (!ok) {
            this.opts.log?.warn('model', '接口地址没有改：换服务器没有得到确认', { provider: p })
            throw new Error(`${PROVIDER_NAMES[p]}的接口地址没有改：换到别的服务器要在弹出的对话框里确认`)
          }
        }
      } finally {
        this.confirming = false
      }
    }
    setSetting(this.opts.db, MODEL_CONFIG_KEY, c)
    this.opts.log?.info('model', '模型设置已保存', { deepseek: c.deepseek.model, qwen: c.qwen.model, vl: c.qwen.vlModel, moved: moved.length })
    // 地址换了，原来的密钥对新地址不算数：课表 AI 核验要跟着断开 / 接上
    this.opts.onKeysChanged?.()
    return this.view()
  }

  setKey(p: ProviderId, key: unknown): ModelConfigView {
    if (!PROVIDERS.includes(p)) throw new Error('没有这个模型服务')
    this.opts.keys.set(p, key, originOf(readModelConfig(this.opts.db)[p].baseUrl))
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

  /**
   * 工具调用话术测试（SPEC-AI-1、SC-5、AI-2，开发版）：话术集 45 句，每句在一个全新的内存库里用真模型走一轮，
   * 不碰用户的数据和聊天记录；结果只有编号、工具名、计数和对错。
   */
  async toolcheck(): Promise<ToolcheckReport> {
    const file = this.opts.toolcheckFile
    if (!file) throw new Error('工具调用话术测试只在开发版里能用')
    if (this.toolcheckRunning) throw new Error('测试已经在跑了')
    this.toolcheckRunning = true
    try {
      const report = await runToolcheck({ llm: this.opts.llm, onProgress: this.opts.onToolcheckProgress })
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(
        file,
        JSON.stringify(
          {
            spec: ['SPEC-AI-1', 'SPEC-SC-5', 'SPEC-AI-2'],
            note: '真模型跑工具调用话术集（句子在 app/main/toolcheck/corpus.ts）；每句一个全新的内存库，固定时钟 2026-10-22 周四 15:58；只有编号、工具名、计数和对错，不含回复内容',
            ...report,
          },
          null,
          2,
        ) + '\n',
        'utf8',
      )
      this.opts.log?.info('model', '工具调用话术测试完成', {
        model: report.model,
        ai1: `${report.ai1.correct}/${report.ai1.total}`,
        falseTriggers: report.ai1.falseTriggers,
        sc5: `${report.sc5.asked}/${report.sc5.total}`,
        ai2: `${report.ai2.corrected}/${report.ai2.total}`,
        offline: report.offline,
        pass: report.pass,
      })
      return { ...report, file }
    } finally {
      this.toolcheckRunning = false
    }
  }
}
