/**
 * 聊天（9 号分支）页面、主进程、测试共用的类型。不引用 Node 或 electron。
 */
import type { ProactiveKind } from '../proactive'
import type { ChatCardView } from './tools'

/** 两家模型服务：DeepSeek 主、通义千问备（通义千问另管课表 AI 核验的 VL 模型） */
export const PROVIDERS = ['deepseek', 'qwen'] as const
export type ProviderId = (typeof PROVIDERS)[number]
export const PROVIDER_NAMES: Record<ProviderId, string> = { deepseek: 'DeepSeek', qwen: '通义千问' }

/** 对话对象：伊蕾娜、Alice 老师（11 号）。聊天记录按人物分，记忆共用 */
export type PersonaId = 'elaina' | 'teacher'

export const PERSONA_IDS: readonly PersonaId[] = ['elaina', 'teacher']

export function isPersonaId(x: unknown): x is PersonaId {
  return x === 'elaina' || x === 'teacher'
}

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
  /** 这句回复下面的卡片（10 号：工具执行结果、待确认方案）；没有是空数组 */
  cards: ChatCardView[]
  /** 人物先开口的消息（11 号）：哪一种；用户说的、普通回复是 null */
  proactive?: ProactiveKind | null
}

/** 离线的原因：两家都没填密钥 / 都连不上（出错、超时） */
export type OfflineReason = 'no_key' | 'unreachable'

/**
 * 主进程推给页面的聊天流（通道 CHAT_STREAM_CHANNEL）。
 *   start    开始回这一轮（turnId = chat:send 返回的）
 *   delta    追加一段字
 *   restart  主模型答到一半断了，换备用模型从头答（或者 10 号检测到「嘴上答应」重新生成）：已经显示的字清掉
 *   done     这一轮结束：message 是存进库的那条回复（停止时没说出字就是 null）
 *   latency  首字耗时测试的进度（设置 → 模型密钥）
 */
export type ChatStreamEvent =
  | { kind: 'start'; turnId: string; /** 人物先开口（11 号）：页面没有发过这一轮，要自己开一个气泡；persona 是谁在说 */ proactive?: ProactiveKind; persona?: PersonaId }
  | { kind: 'delta'; turnId: string; text: string }
  | { kind: 'restart'; turnId: string; provider: ProviderId; /** switch 换了备用模型（默认）；regenerate 检测到「嘴上答应」重新生成（10 号） */ reason?: 'switch' | 'regenerate' }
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
  /** 主进程里改了待办 / 课表（聊天工具执行、卡片确认、撤销）：页面重读 */
  | { kind: 'changed'; scopes: ChangeScope[] }
  /** 工具话术测试（设置 → 模型密钥，开发版）的进度 */
  | { kind: 'toolcheck'; done: number; total: number }
  /** 聊天记录整个换了（11 号：切换了对话对象、删除了全部记忆）：页面重读 persona 的记录 */
  | { kind: 'reset'; persona: PersonaId }
  /** 记忆测试（设置 → 人物，开发版）的进度 */
  | { kind: 'memcheck'; done: number; total: number }

/** reminders：提醒的话被人物改写了（11 号），提醒条重读 */
export type ChangeScope = 'todo' | 'timetable' | 'reminders'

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
    case 'toolcheck':
    case 'memcheck':
      return typeof o.done === 'number' && typeof o.total === 'number'
    case 'changed':
      return Array.isArray(o.scopes) && o.scopes.every((s) => s === 'todo' || s === 'timetable' || s === 'reminders')
    case 'reset':
      return isPersonaId(o.persona)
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
  /** 开发版才有工具调用话术测试（10 号） */
  toolcheckTest: boolean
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
