/**
 * 交付（15 号分支）的纯逻辑：首次启动向导要不要弹、「导出验收记录」里的模型调用统计和路径打码。
 * 不引用 electron 和 node:fs，测试直接用。
 */

/** settings 表里向导的状态 */
export const ONBOARDING_KEY = 'onboarding'

export interface OnboardingState {
  /** 走完（或点了「以后再说」）的时刻；没走过是 null */
  doneAt: number | null
  /** 是不是直接跳过的 */
  skipped: boolean
}

export function normalizeOnboarding(v: unknown): OnboardingState {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    doneAt: typeof o.doneAt === 'number' && Number.isFinite(o.doneAt) ? o.doneAt : null,
    skipped: o.skipped === true,
  }
}

/** 向导的几步，顺序就是显示的顺序（功能分支.md 15 号：学期周次 → 节次 → 作息 → 密钥 → 导入课表；视频不进安装包，资源目录放最前） */
export const WIZARD_STEPS = ['welcome', 'media', 'term', 'routine', 'model', 'import', 'done'] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]

/** 每一步现在是什么情况（向导上打勾用；都是计数和布尔，不含课程名） */
export interface OnboardingChecks {
  /** 能播的场景个数（0–3） */
  mediaOk: number
  /** 第 1 周周一设了没有 */
  term: boolean
  /** 一天几节 */
  periods: number
  /** 作息改过没有（没改过用默认值也能排） */
  routine: boolean
  /** 两家模型各有没有密钥 */
  keys: { deepseek: boolean; qwen: boolean }
  /** 课程门数 */
  courses: number
}

export interface OnboardingView {
  /** 现在要不要弹向导 */
  show: boolean
  state: OnboardingState
  checks: OnboardingChecks
}

/**
 * 要不要弹向导：没走过才弹。启动验证（smoke）、播放器自动验收、桌面验证工具这些自动跑的模式不弹，
 * 免得向导挡住它们要点的页面（smoke 自己单独测向导）。
 */
export function shouldShowWizard(state: OnboardingState, automated: boolean): boolean {
  return !automated && state.doneAt === null
}

// —— 验收记录里的模型调用统计（从 llm 日志里数，只有数字和种类） ——

export interface LlmAttempt {
  provider: string
  outcome: string
  code: number | string | null
}

export interface LlmLogEntry {
  /** 日志文件的日期 + 行首的钟点，ISO 字符串 */
  at: string
  purpose: string
  provider: string | null
  ok: boolean
  switched: boolean
  offline: boolean
  firstTokenMs: number | null
  attempts: LlmAttempt[]
}

/** 一行 llm 日志 → 统计要的字段；不是「调用完成 / 调用失败」那种行返回 null。date 是文件名里的 YYYY-MM-DD */
export function parseLlmLogLine(line: string, date: string): LlmLogEntry | null {
  const m = /^(\d\d:\d\d:\d\d)(?:\.\d+)? \[(信息|警告|错误)\] \[llm\] 调用(完成|失败) (\{.*\})\s*$/.exec(line)
  if (!m) return null
  let f: Record<string, unknown>
  try {
    f = JSON.parse(m[4]) as Record<string, unknown>
  } catch {
    return null
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const attempts = Array.isArray(f.attempts)
    ? f.attempts.map((a) => {
        const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
        const code = typeof o.code === 'number' || typeof o.code === 'string' ? o.code : null
        return { provider: str(o.provider) ?? '?', outcome: str(o.outcome) ?? '?', code }
      })
    : []
  return {
    at: `${date}T${m[1]}`,
    purpose: str(f.purpose) ?? '?',
    provider: str(f.provider),
    ok: m[3] === '完成',
    switched: f.switched === true,
    offline: f.offline === true,
    firstTokenMs: num(f.firstTokenMs),
    attempts,
  }
}

export interface LlmSummary {
  calls: number
  ok: number
  switched: number
  offline: number
  byPurpose: Record<string, number>
  byProvider: Record<string, number>
  /** 每家每种结果的次数，例如 deepseek → { http_error:401: 2, ok: 5 } */
  outcomes: Record<string, Record<string, number>>
  /** 聊天的首字耗时中位数（毫秒） */
  chatFirstTokenMedianMs: number | null
  /** 最近 20 次：时刻、用途、谁答的、是否切换 / 离线、每家的结果（排查 SPEC-AI-5 演示用） */
  recent: Array<{ at: string; purpose: string; provider: string | null; switched: boolean; offline: boolean; attempts: string[] }>
}

export function summarizeLlm(entries: LlmLogEntry[]): LlmSummary {
  const inc = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1)
  const s: LlmSummary = { calls: 0, ok: 0, switched: 0, offline: 0, byPurpose: {}, byProvider: {}, outcomes: {}, chatFirstTokenMedianMs: null, recent: [] }
  const ft: number[] = []
  for (const e of entries) {
    s.calls++
    if (e.ok) s.ok++
    if (e.switched) s.switched++
    if (e.offline) s.offline++
    inc(s.byPurpose, e.purpose)
    if (e.provider) inc(s.byProvider, e.provider)
    for (const a of e.attempts) inc((s.outcomes[a.provider] ??= {}), a.code === null ? a.outcome : `${a.outcome}:${a.code}`)
    if (e.purpose === 'chat' && e.ok && e.firstTokenMs !== null) ft.push(e.firstTokenMs)
  }
  ft.sort((a, b) => a - b)
  if (ft.length) s.chatFirstTokenMedianMs = ft.length % 2 ? ft[(ft.length - 1) / 2] : Math.round((ft[ft.length / 2 - 1] + ft[ft.length / 2]) / 2)
  s.recent = entries.slice(-20).map((e) => ({
    at: e.at,
    purpose: e.purpose,
    provider: e.provider,
    switched: e.switched,
    offline: e.offline,
    attempts: e.attempts.map((a) => `${a.provider}:${a.code === null ? a.outcome : `${a.outcome}:${a.code}`}`),
  }))
  return s
}

/** 路径里的用户主目录换成 ~（验收记录要传回来进仓库，别带用户名）；Windows 不分大小写、两种斜杠都认 */
export function maskHome(p: string | null, home: string): string | null {
  if (!p || !home) return p
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '')
  const h = norm(home)
  const n = norm(p)
  if (n.toLowerCase() === h.toLowerCase()) return '~'
  if (n.toLowerCase().startsWith(h.toLowerCase() + '/')) return '~' + p.slice(h.length)
  return p
}

/** 应用 id：electron-builder.yml 的 appId，也是 Windows 系统通知的 AppUserModelID */
export const APP_ID = 'cn.gongshengdao.app'
