/**
 * 状态机给播放器的「下一段」（13 号分支）。三个场景的状态机都产出 Decision；主进程按清单把它换成 Segment
 * （文件地址、位置、帧数）推给桌面页。
 */
import { FPS, LOOP_FRAMES, playerFades, viewOf, type IslandTime, type LayerId, type SceneId, type SceneManifest } from './manifest'
import type { CabinEntry } from './cabin'

/** 片段的淡入淡出、和上一段交叉淡化、换背景都按帧算（暂停时不走） */
export const ENTER_FADE = 12
export const TIME_CROSSFADE = 24

export interface BgSpec {
  file: string
  /** continue = 换文件时帧号接着走（木屋换背景、岛屿换时段）；restart = 从第 1 帧开始（进场景、木屋 D2 和深夜背景同相位） */
  mode: 'continue' | 'restart'
  /** 和旧背景交叉淡化的帧数，0 = 硬切（背景文件没变时不起作用） */
  fade: number
}

export interface Decision {
  scene: SceneId
  /** 用哪份清单：岛屿是时段，教室 classroom，木屋 cabin */
  variant: string
  layer: LayerId
  /** null = 空场：人物层不显示，等到背景下一个循环边界 */
  clip: string | null
  cam: string
  /** 播放器做的淡入 / 淡出帧数（已做进视频的不算在这里） */
  fadeIn: number
  fadeOut: number
  /** > 0：和上一段的「同名片段旧时段版本」一起从第 1 帧开始播、交叉淡化（岛屿换时段） */
  crossFrom: { variant: string; frames: number } | null
  /** 只在背景循环边界开始（教室 B5、木屋 D2：和背景同相位） */
  phaseLock: boolean
  bg: BgSpec
  /** 这段是为哪个事件播的（播了才从队列里拿掉） */
  serves: number | null
  /** 调试面板 / 日志看的一句话 */
  why: string
  /** 14 号：这段空场开始时切到别的场景（人物已经不在画面里） */
  exit?: ExitTarget | null
}

/** 换到哪个场景、从哪里进（木屋） */
export interface ExitTarget {
  scene: SceneId
  entry: CabinEntry
}

export type Manifests = Partial<Record<string, SceneManifest>>

/** 片段地址：gsd-media://<场景>/<文件名> */
export type UrlOf = (scene: SceneId, file: string) => string

export interface Rect4 {
  x: number
  y: number
  w: number
  h: number
}

/** 推给页面的一段：页面不看清单，只照这个播 */
export interface Segment {
  seq: number
  scene: SceneId
  variant: string
  layer: LayerId
  clip: string | null
  cam: string
  src: string | null
  rect: Rect4 | null
  /** 帧数；空场是一个背景周期 */
  frames: number
  loop: boolean
  fadeIn: number
  fadeOut: number
  phaseLock: boolean
  bg: BgSpec & { src: string }
  /** 交叉淡化的旧版本（同一片段、另一个时段），和本段一起从第 1 帧播 */
  cross: { src: string; rect: Rect4; frames: number } | null
  /** 从第几帧开始（0 起；窗口重建后接着播用） */
  startFrame: number
  why: string
}

/** Decision → Segment；清单里找不到就返回 null（调用方记日志、退回待机） */
export function toSegment(d: Decision, manifests: Manifests, seq: number, urlOf: UrlOf, startFrame = 0): Segment | null {
  const bg = { ...d.bg, src: urlOf(d.scene, d.bg.file) }
  if (d.clip === null)
    // 空场：phaseLock 的等背景转回第 1 帧才开始（「空一圈」）；14 号换场景用的空场马上开始（人物已经淡出了）
    return { seq, scene: d.scene, variant: d.variant, layer: d.layer, clip: null, cam: d.cam, src: null, rect: null, frames: LOOP_FRAMES, loop: false, fadeIn: 0, fadeOut: 0, phaseLock: d.phaseLock, bg, cross: null, startFrame: 0, why: d.why }
  const m = manifests[d.variant]
  const c = m?.clips[d.clip]
  if (!m || !c) return null
  const { cam, view } = viewOf(c, d.cam)
  let cross: Segment['cross'] = null
  if (d.crossFrom) {
    const om = manifests[d.crossFrom.variant]?.clips[d.clip]
    if (om) {
      const ov = viewOf(om, d.cam).view
      cross = { src: urlOf(d.scene, ov.file), rect: { x: ov.x, y: ov.y, w: ov.w, h: ov.h }, frames: d.crossFrom.frames }
    }
  }
  // 播放器做的淡入淡出（木屋 D2）：一次性片段按清单；循环片段只在进场 / 出场那一圈做，由状态机在 Decision 里给
  // （13 号把清单的 12 帧套到了每一圈上，睡着时每 8 秒淡出淡入一次；14 号修）
  const fades = c.loop ? { fadeIn: 0, fadeOut: 0 } : playerFades(c)
  return {
    seq,
    scene: d.scene,
    variant: d.variant,
    layer: d.layer,
    clip: d.clip,
    cam,
    src: urlOf(d.scene, view.file),
    rect: { x: view.x, y: view.y, w: view.w, h: view.h },
    frames: c.frames,
    loop: c.loop,
    fadeIn: Math.max(d.fadeIn, startFrame ? 0 : fades.fadeIn),
    fadeOut: Math.max(d.fadeOut, fades.fadeOut),
    phaseLock: d.phaseLock,
    bg,
    cross,
    startFrame: Math.max(0, Math.min(c.frames - 1, Math.floor(startFrame))),
    why: d.why,
  }
}

/** 两个 Decision 是不是同一件事（主进程判断要不要重新推「下一段」） */
export function sameDecision(a: Decision | null | undefined, b: Decision | null | undefined): boolean {
  if (!a || !b) return a === b
  return (
    a.scene === b.scene &&
    a.variant === b.variant &&
    a.clip === b.clip &&
    a.cam === b.cam &&
    a.fadeIn === b.fadeIn &&
    a.fadeOut === b.fadeOut &&
    a.phaseLock === b.phaseLock &&
    a.serves === b.serves &&
    (a.crossFrom?.variant ?? null) === (b.crossFrom?.variant ?? null) &&
    a.bg.file === b.bg.file &&
    a.bg.mode === b.bg.mode &&
    a.bg.fade === b.bg.fade &&
    (a.exit?.scene ?? null) === (b.exit?.scene ?? null) &&
    (a.exit?.entry ?? null) === (b.exit?.entry ?? null)
  )
}

// —— 帧的换算（页面和主进程都用） ——

/** requestVideoFrameCallback 的 mediaTime → 第几帧（0 起） */
export function frameOf(mediaTime: number, fps = FPS): number {
  return Math.max(0, Math.round(mediaTime * fps))
}

/** 跳到第 f 帧要设的 currentTime：取这一帧时间段的中间，避免落在边界上被解成上一帧 */
export function seekTime(frame: number, fps = FPS): number {
  return (frame + 0.5) / fps
}

/** 播放器做的淡入淡出：第 frame 帧（0 起）人物层的透明度 */
export function fadeOpacity(frame: number, frames: number, fadeIn: number, fadeOut: number): number {
  let a = 1
  if (fadeIn > 0) a = Math.min(a, frame / fadeIn)
  if (fadeOut > 0) a = Math.min(a, (frames - 1 - frame) / fadeOut)
  return Math.max(0, Math.min(1, a))
}

/** 交叉淡化：新的一层在第 frame 帧（0 起）的透明度；旧的一层是 1 − 它 */
export function crossOpacity(frame: number, frames: number): number {
  return frames > 0 ? Math.max(0, Math.min(1, (frame + 1) / frames)) : 1
}

/**
 * 窗口重建后估计现在播到哪一帧：最近一次上报的帧 + 之后过去的时间（暂停时不走）。
 * 超过片段长度返回 null（这段已经播完了，从下一段开始）。
 */
export function estimateFrame(o: { frame: number; reportedAt: number; now: number; playing: boolean; frames: number; loop?: boolean }, fps = FPS): number | null {
  const elapsed = o.playing ? Math.max(0, o.now - o.reportedAt) : 0
  const f = Math.floor(o.frame + (elapsed * fps) / 1000)
  if (o.loop) return f % o.frames
  return f < o.frames ? f : null
}

/** 岛屿的时段名（给调试面板显示） */
export const TIME_TEXT: Record<IslandTime, string> = { morning: '早', noon: '午', night: '夜' }
