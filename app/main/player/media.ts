/**
 * 视频资源（13 号分支；12 号的 desktop/media.ts 扩成三个场景）：视频不进安装包、不进仓库，放在资源目录里。
 * 页面通过 gsd-media://<场景>/<文件名> 读，主进程只给该场景目录里的文件（只认文件名，不认路径），支持 Range。
 *
 * 每个场景的目录按顺序找第一个存在的：
 *   1 设置 → 桌面视频 里选的（settings 的 media.config）
 *   2 环境变量 GSD_MEDIA_DIR：它下面的 island / classroom / cabin 子目录；它本身就是岛屿目录（有 clips_*.json）时当岛屿用
 *   3 默认：Windows D:\gsd_island\output\video、D:\gsd_classroom_v2\output\video、D:\gsd_cabin\output\video；
 *     Mac ~/Desktop/共生岛/视频/{island,classroom,cabin}
 * 读清单后检查引用的文件在不在：缺人物层文件的片段去掉，缺背景的清单整份不用，都写进状态给设置页看。
 * 不引用 electron（Vitest 直接测）。
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import {
  ISLAND_TIMES,
  manifestFiles,
  parseManifest,
  SCENES,
  type Manifests,
  type MediaConfig,
  type MediaDirStatus,
  type SceneId,
  type SceneManifest,
} from '@shared/player'

export const MEDIA_SCHEME = 'gsd-media'

const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' }

export function mediaUrl(scene: SceneId, file: string): string {
  return `${MEDIA_SCHEME}://${scene}/${encodeURIComponent(file)}`
}

const DEFAULT_WIN: Record<SceneId, string> = {
  island: 'D:\\gsd_island\\output\\video',
  classroom: 'D:\\gsd_classroom_v2\\output\\video',
  cabin: 'D:\\gsd_cabin\\output\\video',
}

/** 一个场景目录的候选（按优先级），带来源 */
export function dirCandidates(scene: SceneId, o: { platform: string; home: string; env?: string; config: MediaConfig }): { dir: string; source: MediaDirStatus['source'] }[] {
  const list: { dir: string; source: MediaDirStatus['source'] }[] = []
  if (o.config[scene]) list.push({ dir: o.config[scene]!, source: 'setting' })
  if (o.env) {
    list.push({ dir: join(o.env, scene), source: 'env' })
    if (scene === 'island') list.push({ dir: o.env, source: 'env' })
  }
  list.push({ dir: o.platform === 'win32' ? DEFAULT_WIN[scene] : join(o.home, 'Desktop', '共生岛', '视频', scene), source: 'default' })
  return list
}

/** 这个目录里有没有这个场景的清单 */
function hasManifest(dir: string, scene: SceneId): boolean {
  const files = scene === 'island' ? ISLAND_TIMES.map((t) => `clips_${t}.json`) : [`clips_${scene}.json`]
  return files.some((f) => existsSync(join(dir, f)))
}

/** 读一个场景目录：清单 + 缺的文件（缺人物层的片段去掉，缺背景的清单不用） */
export function loadScene(dir: string, scene: SceneId): { manifests: SceneManifest[]; missing: string[]; problems: string[] } {
  const files = scene === 'island' ? ISLAND_TIMES.map((t) => `clips_${t}.json`) : [`clips_${scene}.json`]
  const manifests: SceneManifest[] = []
  const missing = new Set<string>()
  const problems: string[] = []
  for (const f of files) {
    const p = join(dir, f)
    if (!existsSync(p)) {
      problems.push(`没有 ${f}`)
      continue
    }
    let json: unknown
    try {
      json = JSON.parse(readFileSync(p, 'utf8'))
    } catch {
      problems.push(`${f} 不是合法的 JSON`)
      continue
    }
    const r = parseManifest(json, scene)
    problems.push(...r.problems.map((x) => `${f}：${x}`))
    if (!r.ok) continue
    const m = r.manifest
    const gone = manifestFiles(m).filter((x) => !existsSync(join(dir, x)))
    gone.forEach((x) => missing.add(x))
    if (m.background && gone.includes(m.background)) {
      problems.push(`${f}：背景 ${m.background} 不在，这份清单不用`)
      continue
    }
    for (const [name, c] of Object.entries(m.clips)) {
      for (const [cam, v] of Object.entries(c.views)) if (gone.includes(v.file) || gone.includes(v.background)) delete c.views[cam]
      c.cams = c.cams.filter((k) => c.views[k])
      if (!c.cams.length) {
        delete m.clips[name]
        problems.push(`${f}：${name} 的文件不全，去掉`)
      }
    }
    m.order = m.order.filter((n) => m.clips[n])
    m.flow = m.flow.filter((n) => m.clips[n])
    manifests.push(m)
  }
  return { manifests, missing: [...missing].sort(), problems }
}

/** 三个场景的目录和清单；设置改了调 reload */
export class MediaLibrary {
  private dirs: Partial<Record<SceneId, string>> = {}
  private status: MediaDirStatus[] = []
  private all: Manifests = {}

  constructor(private o: { platform: string; home: string; env?: string; config: () => MediaConfig }) {
    this.reload()
  }

  reload(): void {
    const config = this.o.config()
    this.dirs = {}
    this.all = {}
    this.status = SCENES.map((scene) => {
      const found = dirCandidates(scene, { ...this.o, config }).find((c) => existsSync(c.dir) && hasManifest(c.dir, scene))
      if (!found) {
        const chosen = config[scene]
        return { scene, dir: chosen, source: chosen ? 'setting' : null, variants: [], missing: [], problems: [chosen ? '选的目录里没有这个场景的清单' : '没找到视频目录'], ok: false }
      }
      const { manifests, missing, problems } = loadScene(found.dir, scene)
      this.dirs[scene] = found.dir
      for (const m of manifests) this.all[m.variant] = m
      const variants = manifests.map((m) => m.variant)
      // 岛屿至少要有一个时段有待机；教室 / 木屋清单能用就行
      const ok = scene === 'island' ? manifests.some((m) => !!m.clips.A1_idle) : manifests.length > 0
      return { scene, dir: found.dir, source: found.source, variants, missing, problems, ok }
    })
  }

  get manifests(): Manifests {
    return this.all
  }
  statusList(): MediaDirStatus[] {
    return this.status
  }
  has(scene: SceneId): boolean {
    return !!this.status.find((s) => s.scene === scene)?.ok
  }
  dir(scene: SceneId): string | null {
    return this.dirs[scene] ?? null
  }

  /** 处理一个 gsd-media 请求 */
  serve(url: string, range: string | null): Response {
    let scene: string
    try {
      scene = new URL(url).hostname
    } catch {
      return new Response('地址不对', { status: 400 })
    }
    return serveMediaFile((SCENES as readonly string[]).includes(scene) ? this.dir(scene as SceneId) : null, url, range)
  }
}

/**
 * 14 号：桌面页要读人物层的像素（点没点到人物、头顶在哪），视频元素设了 crossOrigin，这里给跨域头
 * （只有本应用的页面能用这个协议；内容是本机的视频，不是别人的数据）
 */
const CORS = { 'Access-Control-Allow-Origin': '*' }

/** 只给目录里的文件（只认文件名，不认路径），支持 Range */
export function serveMediaFile(dir: string | null, url: string, range: string | null): Response {
  if (!dir) return new Response('没有资源目录', { status: 404 })
  let name: string
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
  } catch {
    return new Response('地址不对', { status: 400 })
  }
  if (!name || name !== basename(name) || name.includes('\\') || name.startsWith('.')) return new Response('不允许', { status: 403 })
  const path = join(dir, name)
  if (!existsSync(path)) return new Response('没有这个文件', { status: 404 })
  const size = statSync(path).size
  const type = TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    let end = m[1] && m[2] ? Number(m[2]) : size - 1
    end = Math.min(end, size - 1)
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    start = Math.max(0, start)
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
    return new Response(body, {
      status: 206,
      headers: { ...CORS, 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    })
  }
  const body = Readable.toWeb(createReadStream(path)) as ReadableStream
  return new Response(body, { status: 200, headers: { ...CORS, 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } })
}
