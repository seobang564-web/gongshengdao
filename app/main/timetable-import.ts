/**
 * 课表导入的主进程服务（8 号分支）：一次导入 = 一个会话（临时目录 userData/import/<随机 id>/）。
 *
 *   recognize  图片 → 识别服务 timetable.recognize（Python，切格 + OCR）→ parseRecognition（TS，表头 / 字段 / 聚类）
 *              → 开了 AI 核验且接上了 AI → crossCheck → 给页面：草稿、提示、校正后的图（data URL）
 *   preview    保存前的确认框：替换 / 追加会新建、修改、删除多少
 *   save       写库（一个事务）→ 回调重排 → 删临时目录
 *   discard    取消：删临时目录
 * 原图和识别结果都不留：临时目录在保存、取消、过期（1 小时）和下次启动时删掉（SPEC-0-3：只在本机，这里连本机也不留）。
 *
 * AI 核验：9 号分支实现 setVlm(fn)（调用通义千问 VL，按 @shared/timetable-import/vlm.ts 的固定 JSON 输出）。
 * 设置里开了、并且用户点过同意（aiConsentAt）才会调用；没接上 / 失败都不影响本地结果。
 *
 * 日志只记会话 id、方法、条数、耗时，不记课程名、图片路径以外的内容（路径也只记文件名后缀）。
 * 这个文件不引用 electron，测试里用假的识别函数直接测。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import {
  DEFAULT_IMPORT_CONFIG,
  crossCheck,
  fromVlm,
  parseRecognition,
  parseVlmJson,
  type ImportConfig,
  type ImportInput,
  type ImportMode,
  type ImportSummary,
  type ImportView,
  type ImportPlan,
  type Recognition,
  type AiStatus,
  type VlmCourse,
} from '@shared/timetable-import'
import type { CourseInput } from '@shared/timetable'
import type { Db } from './db'
import { getSetting, setSetting } from './db/settings'
import { getPeriods } from './db/timetable'
import { applyImport, previewImport } from './db/timetable-import'
import type { Logger } from './log/logger'
import { OcrServiceError } from './ocr-bridge'

export const IMPORT_CONFIG_KEY = 'import.config'
export const IMAGE_TYPES = ['.png', '.jpg', '.jpeg', '.webp', '.bmp']
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024
/** 会话多久没动就当过期（临时目录删掉） */
export const SESSION_TTL_MS = 60 * 60 * 1000
/** 识别一张图最多等多久（第一次要加载模型） */
export const RECOGNIZE_TIMEOUT_MS = 120_000
export const VLM_TIMEOUT_MS = 90_000

/** 调识别服务：参数 {path, workDir, mode}，返回 Recognition（正式环境是 OcrBridge.request，测试里是假的） */
export type RecognizeFn = (params: { path: string; workDir: string; mode: string }) => Promise<Recognition>
/** AI 识别（9 号实现）：给图片路径，返回模型的原始输出（字符串或对象），由这里检查格式 */
export type VlmFn = (imagePath: string) => Promise<unknown>

export interface ImportServiceOptions {
  db: Db
  /** 临时目录的上级（userData/import） */
  dir: string
  recognize: RecognizeFn
  /** 保存成功后重排（TodoService.replan） */
  afterSave?: () => void
  log?: Logger
  now?: () => number
}

interface Session {
  dir: string
  touchedAt: number
  /** 识别用的图（校正后的 normalized.jpg；没有时是原图），「用 AI 识别」再用它 */
  image?: string
  imageUrl?: string | null
  info?: { width: number; height: number; photo: boolean; warped: boolean }
}

function errorView(code: 'service_down' | 'deps_missing' | 'bad_image' | 'failed', message: string): ImportView {
  return { ok: false, code, message }
}

export function normalizeImportConfig(v: unknown): ImportConfig {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ImportConfig>
  return {
    aiCheck: o.aiCheck === true,
    aiConsentAt: typeof o.aiConsentAt === 'number' && Number.isFinite(o.aiConsentAt) ? o.aiConsentAt : null,
  }
}

export class ImportService {
  private sessions = new Map<string, Session>()
  private vlm: VlmFn | null = null
  private now: () => number

  constructor(private opts: ImportServiceOptions) {
    this.now = opts.now ?? Date.now
  }

  /** 9 号分支接 AI：fn = null 表示断开 */
  setVlm(fn: VlmFn | null): void {
    this.vlm = fn
  }

  /** 接上 AI 了没有（没填通义千问密钥时是 false） */
  hasVlm(): boolean {
    return this.vlm !== null
  }

  getConfig(): ImportConfig {
    return normalizeImportConfig(getSetting(this.opts.db, IMPORT_CONFIG_KEY) ?? DEFAULT_IMPORT_CONFIG)
  }

  /** 改设置。打开 AI 核验必须同时带上同意时刻（页面先弹说明框）；关掉时同意记录保留 */
  setConfig(patch: Partial<ImportConfig>): ImportConfig {
    const next = normalizeImportConfig({ ...this.getConfig(), ...patch })
    if (next.aiCheck && next.aiConsentAt === null) throw new Error('打开 AI 核验之前要先同意上传课表图片')
    setSetting(this.opts.db, IMPORT_CONFIG_KEY, next)
    this.opts.log?.info('import', '导入设置已保存', { aiCheck: next.aiCheck })
    return next
  }

  /** 启动时清掉上次留下的临时目录 */
  cleanupAll(): void {
    if (!existsSync(this.opts.dir)) return
    for (const name of readdirSync(this.opts.dir)) rmSync(join(this.opts.dir, name), { recursive: true, force: true })
    this.sessions.clear()
  }

  private expire(): void {
    const t = this.now()
    for (const [id, s] of this.sessions) if (t - s.touchedAt > SESSION_TTL_MS) this.discard(id)
  }

  private newSession(): { id: string; dir: string } {
    this.expire()
    const id = randomUUID()
    const dir = join(this.opts.dir, id)
    mkdirSync(dir, { recursive: true })
    this.sessions.set(id, { dir, touchedAt: this.now() })
    return { id, dir }
  }

  /** 识别一张图。失败时返回 { ok: false, code }，不抛错（页面按 code 显示怎么办） */
  async recognize(input: ImportInput): Promise<ImportView> {
    const t0 = this.now()
    const mode = input.mode ?? 'auto'
    if (!['auto', 'photo', 'screenshot'].includes(mode)) return errorView('bad_image', '识别方式不对')
    const { id, dir } = this.newSession()
    let path: string
    try {
      path = this.stageImage(input, dir)
    } catch (e) {
      this.discard(id)
      return errorView('bad_image', e instanceof Error ? e.message : String(e))
    }

    let rec: Recognition
    try {
      rec = await this.opts.recognize({ path, workDir: dir, mode })
    } catch (e) {
      this.discard(id)
      return this.mapError(e)
    }

    const periodCount = getPeriods(this.opts.db).length
    let parsed = parseRecognition(rec, periodCount)
    let drafts = parsed.drafts
    const normalized = rec.image.file ? join(dir, rec.image.file) : path
    const ai = await this.aiCheck(normalized, periodCount)
    if (ai.courses) {
      if (parsed.method === 'failed') {
        drafts = fromVlm(ai.courses)
        parsed = { ...parsed, method: 'vlm', drafts, maxPeriod: Math.max(0, ...drafts.map((d) => d.endPeriod)) }
      } else drafts = crossCheck(drafts, ai.courses)
    }

    let imageUrl: string | null = null
    if (rec.image.file && existsSync(normalized)) imageUrl = `data:image/jpeg;base64,${readFileSync(normalized).toString('base64')}`
    const image = { width: rec.image.width, height: rec.image.height, photo: rec.image.photo, warped: rec.image.warped }
    const session = this.sessions.get(id)
    if (session) Object.assign(session, { image: existsSync(normalized) ? normalized : path, imageUrl, info: image })
    const ms = this.now() - t0
    this.opts.log?.info('import', '识别完成', {
      session: id.slice(0, 8),
      method: parsed.method,
      cells: rec.grid.cellCount,
      drafts: drafts.length,
      warnings: parsed.warnings.length,
      ai: ai.status.state,
      ms,
    })
    return {
      ok: true,
      sessionId: id,
      imageUrl,
      image,
      method: parsed.method,
      drafts,
      warnings: parsed.warnings,
      failure: parsed.method === 'failed' ? parsed.failure : undefined,
      maxPeriod: parsed.maxPeriod,
      ai: ai.status,
      ms,
    }
  }

  /** 选文件 / 拖进来的直接用原路径；粘贴的图片写进临时目录 */
  private stageImage(input: ImportInput, dir: string): string {
    if ('path' in input) {
      if (typeof input.path !== 'string' || !input.path) throw new Error('没有图片路径')
      if (!IMAGE_TYPES.includes(extname(input.path).toLowerCase())) throw new Error('只支持 png、jpg、webp、bmp 图片')
      if (!existsSync(input.path)) throw new Error('图片不存在（可能已经被移走了）')
      if (statSync(input.path).size > MAX_IMAGE_BYTES) throw new Error('图片太大了（超过 30 MB）')
      return input.path
    }
    const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/bmp': '.bmp' }[input.type]
    if (!ext) throw new Error('粘贴的不是 png / jpg / webp / bmp 图片')
    if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength === 0) throw new Error('粘贴的图片是空的')
    if (input.bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('图片太大了（超过 30 MB）')
    const p = join(dir, `source${ext}`)
    writeFileSync(p, input.bytes)
    return p
  }

  private mapError(e: unknown): ImportView {
    const msg = e instanceof Error ? e.message : String(e)
    this.opts.log?.warn('import', '识别失败', { code: e instanceof OcrServiceError ? e.code : 'bridge', reason: msg.slice(0, 120) })
    if (e instanceof OcrServiceError) {
      if (msg.includes('deps_missing')) {
        return errorView('deps_missing', '识别服务缺少依赖（OpenCV、RapidOCR）。在仓库主目录运行：python3 -m venv .venv && .venv/bin/pip install -r services/ocr/requirements.txt')
      }
      if (/UnidentifiedImageError|图片不存在|cannot identify|DecompressionBomb/.test(msg)) return errorView('bad_image', '这张图片打不开（文件坏了，或者不是图片）')
      return errorView('failed', `识别出错：${msg}`)
    }
    return errorView('service_down', `识别服务没有运行：${msg}`)
  }

  /**
   * 「没认出来」时用 AI 识别这次导入的图（9 号分支，SPEC-TT-4 的多模态兜底）。
   * 页面先弹确认框说明会上传这一张图片，consent 必须是 true（只对这一张，不改设置）。结果 method = 'vlm' 进同一个核对页。
   */
  async aiRecognize(sessionId: string, consent: unknown): Promise<ImportView> {
    if (consent !== true) return errorView('failed', '要先同意上传这张图片')
    const s = this.sessions.get(sessionId)
    if (!s || !s.image || !existsSync(s.image)) return errorView('failed', '这次导入已经过期了，请重新选图')
    if (!this.vlm) return errorView('failed', '还没填通义千问的密钥（设置 → 模型密钥）')
    s.touchedAt = this.now()
    const t0 = this.now()
    const periodCount = getPeriods(this.opts.db).length
    const r = await this.callVlm(s.image, periodCount)
    const ms = this.now() - t0
    this.opts.log?.info('import', 'AI 识别完成', { session: sessionId.slice(0, 8), ok: !!r.courses, courses: r.courses?.length ?? 0, ms })
    if (!r.courses) return errorView('failed', `AI 识别没成功：${'message' in r.status ? r.status.message : '原因不明'}`)
    const drafts = fromVlm(r.courses)
    return {
      ok: true,
      sessionId,
      imageUrl: s.imageUrl ?? null,
      image: s.info ?? { width: 0, height: 0, photo: false, warped: false },
      method: 'vlm',
      drafts,
      warnings: [],
      maxPeriod: Math.max(0, ...drafts.map((d) => d.endPeriod)),
      ai: r.status,
      ms,
    }
  }

  /** AI 核验：设置开了、同意过、接上了 AI 才调；任何失败都只影响 AI 那一半 */
  private async aiCheck(imagePath: string, periodCount: number): Promise<{ status: AiStatus; courses?: VlmCourse[] }> {
    const cfg = this.getConfig()
    if (!cfg.aiCheck || cfg.aiConsentAt === null) return { status: { state: 'off' } }
    return this.callVlm(imagePath, periodCount)
  }

  private async callVlm(imagePath: string, periodCount: number): Promise<{ status: AiStatus; courses?: VlmCourse[] }> {
    if (!this.vlm) return { status: { state: 'unavailable' } }
    let timer: NodeJS.Timeout | undefined
    try {
      const raw = await Promise.race([
        this.vlm(imagePath),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new Error(`${VLM_TIMEOUT_MS / 1000} 秒没有响应`)), VLM_TIMEOUT_MS)
        }),
      ])
      const r = parseVlmJson(raw, periodCount)
      if (!r.ok) return { status: { state: 'failed', message: r.error } }
      return { status: { state: 'done' }, courses: r.courses }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.opts.log?.warn('import', 'AI 核验失败', { reason: message.slice(0, 120) })
      return { status: { state: 'failed', message } }
    } finally {
      clearTimeout(timer)
    }
  }

  preview(courses: CourseInput[], mode: ImportMode): ImportPlan {
    return previewImport(this.opts.db, courses, mode)
  }

  /** 保存进课表；sessionId 是这次导入（保存后删临时目录），手动造的数据可以传 null */
  save(sessionId: string | null, courses: CourseInput[], mode: ImportMode): ImportSummary {
    const summary = applyImport(this.opts.db, courses, mode, this.now())
    this.opts.log?.info('import', '导入的课表已保存', { mode, ...summary })
    if (sessionId) this.discard(sessionId)
    this.opts.afterSave?.()
    return summary
  }

  discard(sessionId: string): void {
    const s = this.sessions.get(sessionId)
    if (!s) return
    rmSync(s.dir, { recursive: true, force: true })
    this.sessions.delete(sessionId)
  }
}
