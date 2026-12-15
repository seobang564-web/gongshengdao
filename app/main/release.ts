/**
 * 交付（15 号分支）：首次启动向导的状态，和「导出验收记录」。
 *
 * 验收记录是 Windows 上的人工演示（新电脑安装、断网、错误密钥、完整演示……）留的证据：一份 JSON，
 * 只有版本、计数、状态和种类——不含课程名、任务名、聊天内容、记忆、密钥；路径里的用户主目录换成 ~。
 * 用户在 设置 → 诊断 点「导出验收记录」，写到桌面「共生岛验收记录」，传回 Mac 进 evidence/release/。
 *
 * 这个文件不引用 electron：版本号、密钥状态、播放器这些从参数传进来，测试里直接造。
 */
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db'
import { getSetting, setSetting } from './db/settings'
import { getPeriods, getWeek1Monday } from './db/timetable'
import { SCHEDULE_CONFIG_KEY } from './db/schedule'
import type { Logger } from './log/logger'
import {
  maskHome,
  normalizeOnboarding,
  ONBOARDING_KEY,
  parseLlmLogLine,
  shouldShowWizard,
  summarizeLlm,
  type LlmLogEntry,
  type OnboardingChecks,
  type OnboardingView,
} from '@shared/release'
import type { MediaDirStatus } from '@shared/player'

export interface ReleaseOptions {
  db: Db
  log: Logger
  logDir: string
  home: string
  /** smoke、播放器自动验收、桌面验证工具：不弹向导 */
  automated: boolean
  hasKey: () => { deepseek: boolean; qwen: boolean }
  media: () => MediaDirStatus[]
  /** 版本、系统、打包与否等（index.ts 从 electron / os 取） */
  env: () => Record<string, unknown>
  /** 识别服务：进程状态 + 依赖 / 模型自检（异步，最多等几秒） */
  ocr: () => Promise<Record<string, unknown>>
  /** 播放器、桌面、日程状态 */
  runtime: () => Record<string, unknown>
  now?: () => number
}

/** 表里的行数：表不在（迁移还没到）返回 null */
function count(db: Db, sql: string): number | null {
  try {
    return Number(db.get<{ n: number }>(sql)?.n ?? 0)
  } catch {
    return null
  }
}

export class ReleaseService {
  private events: Record<string, { count: number; last: number }> = {}

  constructor(private readonly o: ReleaseOptions) {}

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  checks(): OnboardingChecks {
    const { db } = this.o
    return {
      mediaOk: this.o.media().filter((m) => m.ok).length,
      term: getWeek1Monday(db) !== null,
      periods: getPeriods(db).length,
      routine: getSetting(db, SCHEDULE_CONFIG_KEY) !== undefined,
      keys: this.o.hasKey(),
      courses: count(db, 'SELECT COUNT(*) AS n FROM course') ?? 0,
    }
  }

  onboarding(): OnboardingView {
    const state = normalizeOnboarding(getSetting(this.o.db, ONBOARDING_KEY))
    return { show: shouldShowWizard(state, this.o.automated), state, checks: this.checks() }
  }

  /** 向导走完或跳过：以后不再自动弹（设置里每一项都还能改） */
  finishOnboarding(skipped: boolean): OnboardingView {
    setSetting(this.o.db, ONBOARDING_KEY, { doneAt: this.now(), skipped })
    this.o.log.info('release', '首次启动向导', { skipped })
    return this.onboarding()
  }

  /** 事件总线上的每个事件（只记种类、次数和最后一次的时刻） */
  noteEvent(type: string): void {
    const e = (this.events[type] ??= { count: 0, last: 0 })
    e.count++
    e.last = this.now()
  }

  /** 最近 7 天的 llm 日志里数模型调用（日志本来就只有数字和种类） */
  private llmEntries(): LlmLogEntry[] {
    let files: string[] = []
    try {
      files = readdirSync(this.o.logDir).filter((f) => /^llm-\d{4}-\d\d-\d\d\.log$/.test(f)).sort()
    } catch {
      return []
    }
    const out: LlmLogEntry[] = []
    for (const f of files) {
      const date = f.slice(4, 14)
      let text = ''
      try {
        text = readFileSync(join(this.o.logDir, f), 'utf8')
      } catch {
        continue
      }
      for (const line of text.split(/\r?\n/)) {
        const e = parseLlmLogLine(line, date)
        if (e) out.push(e)
      }
    }
    return out
  }

  private database(): Record<string, unknown> {
    const { db } = this.o
    let sqlite: string | null = null
    try {
      sqlite = db.get<{ v: string }>('SELECT sqlite_version() AS v')?.v ?? null
    } catch {
      sqlite = null
    }
    const c = (sql: string) => count(db, sql)
    return {
      sqlite,
      migration: db.version(),
      term: getWeek1Monday(db) !== null,
      periods: getPeriods(db).length,
      courses: c('SELECT COUNT(*) AS n FROM course'),
      courseSlots: c('SELECT COUNT(*) AS n FROM course_slot'),
      overrides: c('SELECT COUNT(*) AS n FROM course_override'),
      tasks: {
        active: c("SELECT COUNT(*) AS n FROM task WHERE status = 'active'"),
        done: c("SELECT COUNT(*) AS n FROM task WHERE status = 'done'"),
      },
      blocks: {
        planned: c("SELECT COUNT(*) AS n FROM schedule_block WHERE status = 'planned'"),
        done: c("SELECT COUNT(*) AS n FROM schedule_block WHERE status = 'done'"),
      },
      events: c('SELECT COUNT(*) AS n FROM event'),
      routines: c('SELECT COUNT(*) AS n FROM routine'),
      reminders: {
        total: c('SELECT COUNT(*) AS n FROM reminder'),
        quiet: c('SELECT COUNT(*) AS n FROM reminder WHERE quiet = 1'),
      },
      chatMessages: c('SELECT COUNT(*) AS n FROM chat_message'),
      chatCards: c('SELECT COUNT(*) AS n FROM chat_card'),
      memories: c('SELECT COUNT(*) AS n FROM memory'),
    }
  }

  /** 拼一份验收记录（note 是导出时用户选的演示项目，例如 offline / wrong_key / full_demo） */
  async record(note: string | null): Promise<Record<string, unknown>> {
    const home = this.o.home
    let ocr: Record<string, unknown>
    try {
      ocr = await this.o.ocr()
    } catch (e) {
      ocr = { error: e instanceof Error ? e.message : String(e) }
    }
    const onboarding = this.onboarding()
    return {
      kind: 'gsd-acceptance-record',
      note,
      generatedAt: new Date(this.now()).toISOString(),
      env: this.o.env(),
      db: this.database(),
      onboarding: { state: onboarding.state, checks: onboarding.checks },
      keys: this.o.hasKey(),
      ocr,
      media: this.o.media().map((m) => ({
        scene: m.scene,
        ok: m.ok,
        source: m.source,
        dir: maskHome(m.dir, home),
        variants: m.variants,
        missing: m.missing.length,
        problems: m.problems.length,
      })),
      events: this.events,
      llm: summarizeLlm(this.llmEntries()),
      runtime: this.o.runtime(),
    }
  }

  /** 写到 dir 下 acceptance_<平台>_<note>_<时刻>.json，返回文件路径 */
  async exportRecord(dir: string, platform: string, note: string | null): Promise<string> {
    const rec = await this.record(note)
    mkdirSync(dir, { recursive: true })
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const safeNote = note ? `_${note.replace(/[^a-z0-9_-]/gi, '')}` : ''
    const file = join(dir, `acceptance_${platform}${safeNote}_${stamp}.json`)
    writeFileSync(file, JSON.stringify(rec, null, 1) + '\n')
    this.o.log.info('release', '导出验收记录', { note })
    return file
  }
}
