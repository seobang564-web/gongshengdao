/**
 * 记忆向量化的主进程这一头（11 号分支）：通过识别服务的 embed.texts 调本机的 bge-small-zh。
 *
 * - 失败不抛错，返回 null：调用方退回「字的二元组重合度」（SPEC-0-4：识别服务起不来不影响聊天）。
 * - 失败以后歇一会儿再试（服务没起来 1 分钟；缺模型 / 缺依赖 5 分钟），免得每句话都白等一次超时。
 * - 识别服务一次只处理一个请求：正在识别课表时检索会等，超时（默认 4 秒）就这一句不用向量。
 * 不引用 electron；识别服务的请求函数、时钟、模型目录从参数进来。日志只记条数、耗时、状态。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MemoryStatus } from '@shared/memory'
import type { Logger } from './log/logger'
import { mainCheckout } from './ocr-python'

export const EMBED_MODEL = 'bge-small-zh-v1.5'
export const EMBED_DIM = 512
export const EMBED_TIMEOUT_MS = 4_000
/** 第一次要加载模型，给长一点 */
export const EMBED_FIRST_TIMEOUT_MS = 30_000

export type EmbedState = MemoryStatus['embed']

export interface Embedder {
  readonly model: string
  /** 返回每句的向量（已归一化）；不可用 / 超时是 null */
  embed(texts: string[], opts?: { timeoutMs?: number }): Promise<Float32Array[] | null>
  state(): EmbedState
}

type Request = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>

/** 开发时模型放在哪：GSD_EMBED_MODEL → 本目录 .models → worktree 主目录的 .models（tools/fetch_embed_model.py 下载的） */
export function devEmbedModelDir(appPath: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.GSD_EMBED_MODEL) return env.GSD_EMBED_MODEL
  const here = join(appPath, '.models', EMBED_MODEL)
  if (existsSync(join(here, 'model.onnx'))) return here
  const main = mainCheckout(appPath)
  if (main) {
    const there = join(main, '.models', EMBED_MODEL)
    if (existsSync(join(there, 'model.onnx'))) return there
  }
  return here
}

function decode(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64')
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer)
}

export class OcrEmbedder implements Embedder {
  readonly model = EMBED_MODEL
  private st: EmbedState = 'unknown'
  private retryAt = 0
  private loaded = false

  constructor(
    private opts: {
      request: Request
      modelDir: string | null
      clock?: () => number
      log?: Pick<Logger, 'info' | 'warn'>
    },
  ) {}

  state(): EmbedState {
    return this.st
  }

  async embed(texts: string[], o: { timeoutMs?: number } = {}): Promise<Float32Array[] | null> {
    if (!texts.length) return []
    const now = (this.opts.clock ?? Date.now)()
    if (now < this.retryAt) return null
    const t0 = now
    try {
      const r = (await this.opts.request(
        'embed.texts',
        { modelDir: this.opts.modelDir, texts },
        this.loaded ? (o.timeoutMs ?? EMBED_TIMEOUT_MS) : Math.max(o.timeoutMs ?? 0, EMBED_FIRST_TIMEOUT_MS),
      )) as { model?: string; dim?: number; vectors?: string[] }
      if (!Array.isArray(r?.vectors) || r.vectors.length !== texts.length || r.model !== EMBED_MODEL) throw new Error('bad_response')
      const vecs = r.vectors.map(decode)
      if (vecs.some((v) => v.length !== EMBED_DIM)) throw new Error('bad_dim')
      if (this.st !== 'ready') this.opts.log?.info('memory', '向量模型可用', { model: EMBED_MODEL })
      this.st = 'ready'
      this.loaded = true
      this.opts.log?.info('memory', '向量化', { n: texts.length, ms: (this.opts.clock ?? Date.now)() - t0 })
      return vecs
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const next: EmbedState = msg.includes('model_missing') ? 'no_model' : msg.includes('deps_missing') ? 'no_deps' : this.st === 'ready' && /超时|timeout/i.test(msg) ? 'ready' : 'down'
      // 正在识别课表导致的超时：模型是好的，这一句不用向量就行，不歇
      if (!(next === 'ready')) this.retryAt = (this.opts.clock ?? Date.now)() + (next === 'down' ? 60_000 : 300_000)
      if (next !== this.st) this.opts.log?.warn('memory', '向量模型不可用，退回字面相似度', { state: next })
      this.st = next
      return null
    }
  }
}

/** 模型目录里有没有 manifest（下载脚本写的），诊断页用；没有是 null */
export function modelManifest(dir: string | null): { revision: string } | null {
  if (!dir) return null
  try {
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { revision?: string }
    return typeof m.revision === 'string' ? { revision: m.revision } : null
  } catch {
    return null
  }
}
