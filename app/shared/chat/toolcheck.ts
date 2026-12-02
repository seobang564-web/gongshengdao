/**
 * 工具调用话术测试（10 号分支，SPEC-AI-1、SC-5、AI-2）的报告结构。跑法在 app/main/toolcheck/run.ts，
 * 开发版 设置 → 模型密钥 → 工具调用话术测试 显示它。只有句子编号、工具名、计数和对错，不含内容。
 */
import type { ToolName } from './tools'

export interface CaseResult {
  set: 'ai1' | 'sc5' | 'ai2'
  id: string
  expect: ToolName | null
  /** 这一轮执行过的工具：「add_task:ok」「add_task:ask」 */
  tools: string[]
  /** 会改日程的工具里，有没有调到期望的那个（不管结果） */
  called: boolean
  /** 闲聊时调了会改日程的工具 */
  falseTrigger: boolean
  /** sc5：最后的回复在追问（有问号 / 问多久） */
  asked?: boolean
  /** sc5：库里多了任务 */
  taskWritten?: boolean
  /** ai2：第一版是不是假答应、重新生成了没有、最后的回复还有没有没兑现的「办好了」 */
  promiseIssue?: string | null
  regenerated?: boolean
  fallback?: boolean
  finalFalse?: boolean
  pass: boolean
  offline: boolean
  ms: number
}

export interface ToolcheckReport {
  startedAt: number
  model: string | null
  ai1: { total: number; correct: number; accuracy: number; chat: number; falseTriggers: number; pass: boolean }
  sc5: { total: number; asked: number; written: number; pass: boolean }
  ai2: { total: number; corrected: number; detected: number; pass: boolean }
  offline: number
  pass: boolean
  cases: CaseResult[]
  /** 写到了哪个文件（只在页面上显示，文件里不写本机路径） */
  file?: string | null
}

