/**
 * 桌面页要播的视频（12 号先用来验证；13 号播放器接着用）：视频不进安装包、不进仓库，放在资源目录里，
 * 页面通过自定义协议 gsd-media://media/<文件名> 读，主进程只给资源目录里的文件，支持 Range（视频要能跳）。
 *
 * 资源目录：环境变量 GSD_MEDIA_DIR → 默认位置（Windows `D:\gsd_island\output\video`，Mac `~/Desktop/共生岛/视频/island`）。
 * 13 号会把它做成设置项。
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { DesktopMedia } from '@shared/desktop'

export const MEDIA_SCHEME = 'gsd-media'

const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' }

export function mediaUrl(file: string): string {
  return `${MEDIA_SCHEME}://media/${encodeURIComponent(file)}`
}

/** 资源目录的候选（第一个存在的生效） */
export function mediaDirCandidates(platform: string, home: string, env?: string): string[] {
  const list = env ? [env] : []
  if (platform === 'win32') list.push('D:\\gsd_island\\output\\video')
  else list.push(join(home, 'Desktop', '共生岛', '视频', 'island'))
  return list
}

export function findMediaDir(candidates: string[]): string | null {
  return candidates.find((d) => existsSync(d)) ?? null
}

/** 现在是哪个时段：岛屿只有早、午、夜三套（夜 = 18 点到第二天 6 点） */
export function timeOfDay(hour: number): 'morning' | 'noon' | 'night' {
  return hour >= 6 && hour < 11 ? 'morning' : hour >= 11 && hour < 18 ? 'noon' : 'night'
}

interface ClipEntry {
  name?: string
  file?: string
  loop?: boolean
  x?: number
  y?: number
  w?: number
  h?: number
  crop?: number[]
}

/**
 * 读 clips_<时段>.json：背景 + 站立待机 A1 循环（验证、帧率计数用；完整的状态机是 13 号）。
 * 这个时段的文件不全就试别的时段；都没有返回 null（页面显示静帧）。
 */
export function islandMedia(dir: string | null, hour: number): DesktopMedia | null {
  if (!dir) return null
  const first = timeOfDay(hour)
  for (const time of [first, ...(['noon', 'night', 'morning'] as const).filter((t) => t !== first)]) {
    const manifest = join(dir, `clips_${time}.json`)
    if (!existsSync(manifest)) continue
    try {
      const m = JSON.parse(readFileSync(manifest, 'utf8')) as { background?: string; resolution?: number[]; clips?: ClipEntry[] }
      const bg = m.background ?? `bg_${time}.mp4`
      if (!existsSync(join(dir, bg))) continue
      const [width = 2560, height = 1440] = m.resolution ?? []
      const idle = (m.clips ?? []).find((c) => c.name === 'A1_idle') ?? (m.clips ?? []).find((c) => c.loop)
      const overlays = []
      if (idle) {
        const file = idle.file ?? `${idle.name}_${time}.webm`
        const [x, y, w, h] = idle.crop ?? [idle.x ?? 0, idle.y ?? 0, idle.w ?? 0, idle.h ?? 0]
        if (existsSync(join(dir, file)) && w && h) overlays.push({ src: mediaUrl(file), x: x!, y: y!, w, h: h! })
      }
      return { bg: mediaUrl(bg), width, height, overlays }
    } catch {
      continue
    }
  }
  return null
}

/** 处理一个 gsd-media 请求：只给资源目录里的文件（只认文件名，不认路径），支持 Range */
export function serveMediaFile(dir: string | null, url: string, range: string | null): Response {
  if (!dir) return new Response('没有资源目录', { status: 404 })
  let name: string
  try {
    name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
  } catch {
    return new Response('地址不对', { status: 400 })
  }
  if (!name || name !== basename(name) || name.startsWith('.')) return new Response('不允许', { status: 403 })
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
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    })
  }
  const body = Readable.toWeb(createReadStream(path)) as ReadableStream
  return new Response(body, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } })
}
