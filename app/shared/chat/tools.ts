/**
 * 聊天工具（10 号分支，开题 5.4，SPEC-AI-1、AI-2、SC-5）：给模型的 6 个工具定义、参数检查、结果和卡片的结构。纯逻辑，页面和主进程共用。
 *
 *   查询类  query_schedule                         直接执行，不出卡片
 *   新增类  add_task、update_progress               直接执行（任务录入 / 勾选不走确认，用户 12-02 定的），出结果卡片，可一键撤销
 *           add_event                              什么都不用挪 → 当新增类直接生效、出结果卡片；要挪 → 待确认卡片
 *   改动类  report_course_change、reduce_daily      一律只出待确认卡片（6 号的方案 → 用户确认才写）
 *
 * 大模型只做「自然语言 → 字段」，不排时间（SPEC-SC-5）：排到哪里由 4 号的排程算。
 * 参数检查在主进程做，不靠模型自觉：截止必须晚于现在；没说耗时（用户的话里找不到时长）不写库，让模型追问。
 */
import type { Proposal } from '../reschedule'
import type { TaskKind } from '../events'

export const TOOL_NAMES = ['query_schedule', 'add_task', 'update_progress', 'add_event', 'report_course_change', 'reduce_daily'] as const
export type ToolName = (typeof TOOL_NAMES)[number]
export const isToolName = (v: unknown): v is ToolName => (TOOL_NAMES as readonly unknown[]).includes(v)

/** 会改日程的工具（「嘴上答应」检测看这几个有没有成功执行） */
export const ACTION_TOOLS: readonly ToolName[] = ['add_task', 'update_progress', 'add_event', 'report_course_change', 'reduce_daily']

/** OpenAI function calling 格式的工具定义（主进程原样交给 LlmClient） */
export interface ToolSpec {
  type: 'function'
  function: { name: ToolName; description: string; parameters: Record<string, unknown> }
}

const DATE = { type: 'string', description: '日期 YYYY-MM-DD（按【现在】一节换算「明天」「下周三」）' }
const CLOCK = { type: 'string', description: '钟点 HH:MM，24 小时制' }

export const TOOL_SPECS: ToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'query_schedule',
      description: '查某几天的课、待办阶段（带 block_id）、临时活动，以及还没完成的任务（带 task_id、截止、剩余分钟）。用户问安排、或者要改进度 / 减量但你不知道 id 时先查。',
      parameters: {
        type: 'object',
        properties: { date: DATE, days: { type: 'integer', minimum: 1, maximum: 7, description: '从 date 起查几天，默认 1' } },
        required: ['date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_task',
      description:
        '新增一个任务，系统自动排进空闲时间。estimate_min 必须是用户亲口说过的耗时，用户没说就不要调用，先问「大概要多久」。课程作业必须有截止；用户没说几点按 23:59。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '任务名，简短，例如「高数作业」' },
          kind: { type: 'string', enum: ['homework', 'daily', 'flexible'], description: 'homework 课程作业（有截止）；daily 每日必做（每天做，如背单词）；flexible 可调整活动（今天做就行，如健身）' },
          estimate_min: { type: 'integer', minimum: 1, maximum: 6000, description: '预计耗时（分钟）；每日必做是每天几分钟' },
          deadline_date: { ...DATE, description: '课程作业的截止日期 YYYY-MM-DD' },
          deadline_time: { ...CLOCK, description: '课程作业的截止钟点 HH:MM；没说按 23:59' },
        },
        required: ['title', 'kind', 'estimate_min'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_progress',
      description:
        '记录任务进度。segment_done：做完了一段（用户说「刚写完一段 / 背完单词了」）；finished：整个任务写完了；remaining：还剩多少分钟没做（要 remaining_min）。task_id 不知道就先 query_schedule。',
      parameters: {
        type: 'object',
        properties: {
          task_id: { type: 'integer' },
          action: { type: 'string', enum: ['segment_done', 'finished', 'remaining'] },
          block_id: { type: 'integer', description: '做完的是哪一段（可不填，默认今天这个任务最早一段没勾的）' },
          remaining_min: { type: 'integer', minimum: 1, maximum: 6000, description: 'action = remaining 时：还要多少分钟（用户说的）' },
        },
        required: ['task_id', 'action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_event',
      description: '加一个临时活动（班会、社团、聚餐……占掉一段时间）。和已有安排冲突时会出确认卡片，由用户决定，你不要说已经改好了。',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, date: DATE, start: CLOCK, end: CLOCK },
        required: ['title', 'date', 'start', 'end'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'report_course_change',
      description:
        '用户说某节课停课、改时间、换教室、补课。只会出一张确认卡片，用户确认才生效。cancel 停课；move 改到别的时间（new_date + 节次）；room 换教室（new_room）；makeup 补课（date 是补课那天 + 节次）。',
      parameters: {
        type: 'object',
        properties: {
          course: { type: 'string', description: '课程名（课表里的名字，可以只写一部分，如「高数」）' },
          action: { type: 'string', enum: ['cancel', 'move', 'room', 'makeup'] },
          date: { ...DATE, description: '原来上课那天（补课：补课那天）YYYY-MM-DD' },
          start_period: { type: 'integer', minimum: 1, description: '这门课那天上好几次时，是从第几节开始的那次（可不填）' },
          new_date: { ...DATE, description: 'move：调到哪天' },
          new_start_period: { type: 'integer', minimum: 1, description: 'move / makeup：从第几节' },
          new_end_period: { type: 'integer', minimum: 1, description: 'move / makeup：到第几节' },
          new_room: { type: 'string', description: 'room 必填；move / makeup 可选' },
        },
        required: ['course', 'action', 'date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reduce_daily',
      description: '每日必做某天少做一点（用户说「今天单词少背点 / 今天不跑步了」）。只出确认卡片。minutes 是减到几分钟，0 = 这天不做。',
      parameters: {
        type: 'object',
        properties: { task_id: { type: 'integer' }, date: DATE, minutes: { type: 'integer', minimum: 0 } },
        required: ['task_id', 'date', 'minutes'],
      },
    },
  },
]

/**
 * 工具执行的结果（交回给模型的 JSON；也决定卡片）
 *   ok          执行了
 *   proposal    出了待确认卡片，用户还没点
 *   ask         信息不够，没执行：模型要照 hint 追问（need_estimate 没说耗时、need_deadline 作业没截止、ambiguous 课程对不上……）
 *   error       参数不对、操作不成立
 */
export type ToolOutcome = 'ok' | 'proposal' | 'ask' | 'error'
export type ToolCode =
  | 'need_estimate'
  | 'estimate_unclear'
  | 'need_deadline'
  | 'deadline_past'
  | 'ambiguous'
  | 'not_found'
  | 'bad_args'
  | 'failed'

export interface ToolResult {
  outcome: ToolOutcome
  code?: ToolCode
  /** 给模型的一句话：做了什么 / 为什么没做 / 该问什么 */
  message: string
  /** 给模型的数据（查询结果、新任务排在哪、候选课程……） */
  data?: unknown
}

/** 一轮里执行过的一个工具（存在那句回复的 chat_message.tool_calls；以后的上下文里写成一行系统记录） */
export interface ToolRecord {
  name: string
  outcome: ToolOutcome
  code?: ToolCode
  /** 交给模型的那句话（只在本机，日志和证据不记） */
  message: string
}

/** 以后的上下文里，那句回复后面跟的一行系统记录 */
export function toolNote(records: readonly ToolRecord[]): string {
  return `（系统记录：上面这句回复时执行了工具——${records.map((r) => `${r.name}：${r.message}`).join('；')}）`
}

// —— 卡片（chat_card 表的一行，页面显示在那句回复下面）——

/**
 * 卡片状态
 *   结果卡   done 已执行（可撤销）→ undone 已撤销
 *   待确认卡 pending 等用户点 → applied 确认调整 / kept 暂不调整 / discarded 放弃 / expired 方案过期（重启过或超过 1 小时）
 */
export type CardStatus = 'done' | 'undone' | 'pending' | 'applied' | 'kept' | 'discarded' | 'expired'
export type CardType = 'result' | 'proposal'

/** 撤销结果卡要的东西 */
export type CardUndo =
  | { kind: 'task'; taskId: number }
  | { kind: 'check'; blockId: number }
  | { kind: 'progress'; taskId: number; remainingMin: number }
  | { kind: 'event'; eventId: number }

export interface ResultCardBody {
  title: string
  lines: string[]
  undo: CardUndo | null
}

export interface ChatCardView {
  id: number
  tool: ToolName
  type: CardType
  status: CardStatus
  /** 结果卡 */
  result?: ResultCardBody
  /** 待确认卡：6 号的方案（文案用 proposalLines） */
  proposal?: Proposal
  /** 处理完以后的一句话（「已撤销」「已记上调课：……」） */
  note?: string
}

export type CardAction = 'confirm' | 'keep' | 'discard' | 'undo'

/** chat:card 的结果：卡片的新样子（失败时 error 是给人看的） */
export interface CardActionResult {
  card: ChatCardView
  error?: string
}

// —— 参数检查 ——

export interface AddTaskArgs {
  title: string
  kind: TaskKind
  estimate_min: number
  deadline_date?: string
  deadline_time?: string
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** 模型给的参数（JSON 字符串）→ 对象；解析不了是 null */
export function parseArgs(raw: string): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 数字可能被模型写成字符串「120」：能转就转 */
export function intArg(v: unknown): number | undefined {
  if (isInt(v)) return v
  if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) return Number(v)
  return undefined
}

export function strArg(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}
