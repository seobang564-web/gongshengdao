/**
 * 聊天（9 号分支）页面、主进程、测试共用的类型。不引用 Node 或 electron。
 */

/** 两家模型服务：DeepSeek 主、通义千问备（通义千问另管课表 AI 核验的 VL 模型） */
export const PROVIDERS = ['deepseek', 'qwen'] as const
export type ProviderId = (typeof PROVIDERS)[number]
export const PROVIDER_NAMES: Record<ProviderId, string> = { deepseek: 'DeepSeek', qwen: '通义千问' }

/** 人物：9 号只有伊蕾娜，11 号加老师 */
export type PersonaId = 'elaina'

/** 一条聊天记录的状态：ok 正常；offline 两家都不可用时的固定回复；stopped 用户中途停止 */
export type ChatStatus = 'ok' | 'offline' | 'stopped' | 'error'

/** 页面显示用的一条聊天记录 */
export interface ChatMessageView {
  id: number
  role: 'user' | 'assistant'
  content: string
  status: ChatStatus
  /** 哪个模型回的；用户的话、离线回复是 null */
  model: string | null
  createdAt: number
}

/** 离线的原因：两家都没填密钥 / 都连不上（出错、超时） */
export type OfflineReason = 'no_key' | 'unreachable'

/**
 * 主进程推给页面的聊天流（通道 CHAT_STREAM_CHANNEL）。
 *   start    开始回这一轮（turnId = chat:send 返回的）
 *   delta    追加一段字
 *   restart  主模型答到一半断了，换备用模型从头答：已经显示的字清掉
 *   done     这一轮结束：message 是存进库的那条回复（停止时没说出字就是 null）
 *   latency  首字耗时测试的进度（设置 → 模型密钥）
 */
export type ChatStreamEvent =
  | { kind: 'start'; turnId: string }
  | { kind: 'delta'; turnId: string; text: string }
  | { kind: 'restart'; turnId: string; provider: ProviderId }
  | {
      kind: 'done'
      turnId: string
      message: ChatMessageView | null
      /** 换到了备用模型 */
      switched: boolean
      offline: OfflineReason | null
      stopped: boolean
    }
  | { kind: 'latency'; done: number; total: number; lastMs: number | null }

export function isChatStreamEvent(v: unknown): v is ChatStreamEvent {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  switch (o.kind) {
    case 'start':
      return typeof o.turnId === 'string'
    case 'delta':
      return typeof o.turnId === 'string' && typeof o.text === 'string'
    case 'restart':
      return typeof o.turnId === 'string'
    case 'done':
      return typeof o.turnId === 'string' && typeof o.switched === 'boolean' && typeof o.stopped === 'boolean'
    case 'latency':
      return typeof o.done === 'number' && typeof o.total === 'number'
    default:
      return false
  }
}

/** chat:send 的结果：用户这句已经存好，回复走流式通道 */
export interface ChatSendResult {
  turnId: string
  message: ChatMessageView
}

/** 模型名和接口地址（settings 表 model.config；不含密钥） */
export interface ModelConfig {
  deepseek: { baseUrl: string; model: string }
  qwen: { baseUrl: string; model: string; vlModel: string }
}

/** 设置页看到的：配置 + 有没有填密钥（密钥本身永远不给页面） */
export interface ModelConfigView {
  config: ModelConfig
  defaults: ModelConfig
  hasKey: Record<ProviderId, boolean>
  /** 这台电脑能不能加密保存密钥（safeStorage） */
  encryption: boolean
  /** 开发版才有首字耗时测试 */
  latencyTest: boolean
}

/** 测试连接的结果 */
export interface ModelTestResult {
  ok: boolean
  model: string
  firstTokenMs: number | null
  totalMs: number
  /** 失败原因（「没填密钥」「密钥不对（401）」「10 秒没有响应」……） */
  error: string | null
}

/** 首字耗时测试（SPEC-AI-4）一次的结果：只有模型名和耗时，不记内容 */
export interface LatencySample {
  i: number
  model: string | null
  provider: ProviderId | null
  switched: boolean
  offline: boolean
  firstTokenMs: number | null
  totalMs: number
}

export interface LatencyReport {
  startedAt: number
  count: number
  ok: number
  switched: number
  offline: number
  medianFirstTokenMs: number | null
  p90FirstTokenMs: number | null
  maxFirstTokenMs: number | null
  /** 中位数 ≤ 2000 毫秒 */
  pass: boolean
  samples: LatencySample[]
  /** 写到了哪个文件（开发版写进仓库 evidence/chat/latency.json） */
  file: string | null
}
