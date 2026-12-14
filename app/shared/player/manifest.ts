/**
 * 片段清单（clips_*.json）的读取（13 号分支）：三个场景的清单格式不完全一样，这里统一成 SceneManifest。
 *
 *   岛屿   clips_{morning,noon,night}.json：一个时段一份，片段只有一个机位，顶层 background 就是这个时段的背景
 *   教室   clips_classroom.json：顶层 layers，每个片段有 layer（elaina / teacher）
 *   木屋   clips_cabin.json：片段的 views 按机位给文件、背景、位置；flow 是一晚的顺序；fade_mode 区分已做进视频 / 播放器做
 * 统一以后每个片段都有 views（岛屿、教室补成单机位 main），播放器只认 views。
 * 清单格式见 docs/04_Harness/播放器接入说明.md、木屋室内接入说明.md。纯函数，不读文件。
 */

export const FPS = 24
export const LOOP_FRAMES = 192

export const SCENES = ['island', 'classroom', 'cabin'] as const
export type SceneId = (typeof SCENES)[number]

export const ISLAND_TIMES = ['morning', 'noon', 'night'] as const
export type IslandTime = (typeof ISLAND_TIMES)[number]

export const LAYERS = ['elaina', 'teacher'] as const
export type LayerId = (typeof LAYERS)[number]

/** 一个机位的人物层：文件、要配的背景、在 2560×1440 画面里的位置（左上角 + 大小） */
export interface ClipView {
  file: string
  background: string
  x: number
  y: number
  w: number
  h: number
}

export interface ClipDef {
  name: string
  frames: number
  loop: boolean
  layer: LayerId
  /** 起止位置、姿势（岛屿、教室有；木屋没有，填 'cabin' / 'stand'） */
  from: string
  to: string
  poseFrom: string
  poseTo: string
  /** 进 / 出场淡入淡出的帧数 */
  fadeIn: number
  fadeOut: number
  /** baked = 已做进视频；player = 播放器自己做（只有木屋 D2） */
  fadeMode: 'baked' | 'player'
  next: string | null
  trigger: string | null
  /** 机位，第一个是默认 */
  cams: string[]
  views: Record<string, ClipView>
}

export interface SceneManifest {
  scene: SceneId
  /** 岛屿是时段（morning / noon / night），教室是 classroom，木屋是 cabin */
  variant: string
  /** 场景默认背景（岛屿、教室）；木屋没有，按片段的 views 走 */
  background: string | null
  width: number
  height: number
  fps: number
  loopFrames: number
  layers: LayerId[]
  clips: Record<string, ClipDef>
  /** 清单里的片段顺序 */
  order: string[]
  /** 木屋：一晚的顺序（只留真有的片段名） */
  flow: string[]
}

export type ParseResult = { ok: true; manifest: SceneManifest; problems: string[] } | { ok: false; problems: string[] }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** 文件名只能是一个名字（不带路径），播放器按场景目录 + 文件名去读 */
function fileName(v: unknown): string | null {
  const s = str(v)
  return s && !/[\\/]/.test(s) && !s.startsWith('.') ? s : null
}

function parseView(raw: Record<string, unknown>, fallbackBg: string | null): ClipView | null {
  const file = fileName(raw.file)
  const background = fileName(raw.background) ?? fallbackBg
  const [x, y, w, h] = [num(raw.x), num(raw.y), num(raw.w), num(raw.h)]
  if (!file || !background || x === null || y === null || !w || !h || w <= 0 || h <= 0) return null
  return { file, background, x, y, w, h }
}

/** 读一份清单。scene 由调用方给（按目录定），variant 从清单里读 */
export function parseManifest(json: unknown, scene: SceneId): ParseResult {
  const problems: string[] = []
  if (!json || typeof json !== 'object') return { ok: false, problems: ['清单不是 JSON 对象'] }
  const o = json as Record<string, unknown>
  const variant = scene === 'island' ? str(o.time) : scene
  if (scene === 'island' && !ISLAND_TIMES.includes(variant as IslandTime)) return { ok: false, problems: [`岛屿清单的 time 不是 morning / noon / night：${String(o.time)}`] }
  const [width = 2560, height = 1440] = Array.isArray(o.resolution) ? (o.resolution as number[]) : []
  const fps = num(o.fps) ?? FPS
  const loopFrames = num(o.loop_frames) ?? LOOP_FRAMES
  if (fps !== FPS) problems.push(`fps 是 ${fps}，播放器按 ${FPS} 处理`)
  if (loopFrames !== LOOP_FRAMES) problems.push(`loop_frames 是 ${loopFrames}，播放器按 ${LOOP_FRAMES} 处理`)
  const background = scene === 'cabin' ? null : fileName(o.background)
  if (scene !== 'cabin' && !background) return { ok: false, problems: ['没有 background'] }
  const layers = (Array.isArray(o.layers) ? (o.layers as unknown[]) : ['elaina']).filter((l): l is LayerId => LAYERS.includes(l as LayerId))
  if (!layers.length) layers.push('elaina')

  const clips: Record<string, ClipDef> = {}
  const order: string[] = []
  const rawClips = Array.isArray(o.clips) ? (o.clips as unknown[]) : []
  if (!rawClips.length) return { ok: false, problems: ['清单里没有片段'] }
  for (const rc of rawClips) {
    if (!rc || typeof rc !== 'object') continue
    const c = rc as Record<string, unknown>
    const name = str(c.name)
    const frames = num(c.frames)
    if (!name || !frames || frames < 2 || !Number.isInteger(frames)) {
      problems.push(`片段 ${name ?? '?'} 的名字或帧数不对，跳过`)
      continue
    }
    if (clips[name]) {
      problems.push(`片段 ${name} 重复，用第一个`)
      continue
    }
    const views: Record<string, ClipView> = {}
    if (c.views && typeof c.views === 'object') {
      for (const [cam, rv] of Object.entries(c.views as Record<string, unknown>)) {
        const v = rv && typeof rv === 'object' ? parseView(rv as Record<string, unknown>, background) : null
        if (v) views[cam] = v
        else problems.push(`片段 ${name} 的机位 ${cam} 不完整，跳过`)
      }
    } else {
      const v = parseView(c, background)
      if (v) views.main = v
    }
    const listed = Array.isArray(c.cams) ? (c.cams as unknown[]).filter((k): k is string => typeof k === 'string' && !!views[k]) : []
    const cams = listed.length ? listed : Object.keys(views)
    if (!cams.length) {
      problems.push(`片段 ${name} 没有可用的机位（文件 / 位置缺），跳过`)
      continue
    }
    const layer = LAYERS.includes(c.layer as LayerId) ? (c.layer as LayerId) : 'elaina'
    const loop = c.loop === true
    if (loop && frames % loopFrames !== 0) problems.push(`循环片段 ${name} 是 ${frames} 帧，不是 ${loopFrames} 的整数倍`)
    clips[name] = {
      name,
      frames,
      loop,
      layer,
      from: str(c.from) ?? scene,
      to: str(c.to) ?? scene,
      poseFrom: str(c.pose_from) ?? 'stand',
      poseTo: str(c.pose_to) ?? 'stand',
      fadeIn: Math.max(0, num(c.fade_in) ?? 0),
      fadeOut: Math.max(0, num(c.fade_out) ?? 0),
      fadeMode: c.fade_mode === 'player' ? 'player' : 'baked',
      next: str(c.next),
      trigger: str(c.trigger),
      cams,
      views,
    }
    order.push(name)
  }
  if (!order.length) return { ok: false, problems: [...problems, '没有能用的片段'] }
  for (const c of Object.values(clips)) if (c.next && !clips[c.next]) problems.push(`片段 ${c.name} 的 next ${c.next} 不在清单里`)
  const flow = Array.isArray(o.flow) ? (o.flow as unknown[]).filter((n): n is string => typeof n === 'string' && !!clips[n]) : []
  return {
    ok: true,
    manifest: { scene, variant: variant!, background, width, height, fps: FPS, loopFrames: LOOP_FRAMES, layers, clips, order, flow },
    problems,
  }
}

/** 清单引用到的所有文件（背景 + 人物层），检查资源目录缺什么用 */
export function manifestFiles(m: SceneManifest): string[] {
  const set = new Set<string>()
  if (m.background) set.add(m.background)
  for (const c of Object.values(m.clips))
    for (const v of Object.values(c.views)) {
      set.add(v.file)
      set.add(v.background)
    }
  return [...set].sort()
}

/** 片段在这个机位的人物层；机位不存在就用默认机位 */
export function viewOf(c: ClipDef, cam?: string | null): { cam: string; view: ClipView } {
  const k = cam && c.views[cam] ? cam : c.cams[0]!
  return { cam: k, view: c.views[k]! }
}

/** 播放器要自己做的淡入 / 淡出帧数（baked 的已经在视频里了） */
export function playerFades(c: ClipDef): { fadeIn: number; fadeOut: number } {
  return c.fadeMode === 'player' ? { fadeIn: c.fadeIn, fadeOut: c.fadeOut } : { fadeIn: 0, fadeOut: 0 }
}

/** 片段播完时人物还在不在画面里（结尾已淡出的就不在了） */
export function endsHidden(c: ClipDef): boolean {
  return c.fadeMode === 'baked' && c.fadeOut > 0
}
